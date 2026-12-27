package service

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
)

func TestListAICallLogsSkipsBadLinesAndBoundsCache(t *testing.T) {
	dir := t.TempDir()
	oldDir := config.Cfg.AILogDir
	config.Cfg.AILogDir = dir
	t.Cleanup(func() { config.Cfg.AILogDir = oldDir })
	clearAILogIndexCache()
	t.Cleanup(clearAILogIndexCache)

	fileCount := aiLogIndexCacheLimit + 2
	files := make([]string, fileCount)
	for day := 0; day < fileCount; day++ {
		date := time.Date(2026, 12, 21+day, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		validA, err := json.Marshal(model.AICallLog{CreatedAt: date + "T00:00:00Z", Model: "model-a", Status: 200})
		if err != nil {
			t.Fatal(err)
		}
		validB, err := json.Marshal(model.AICallLog{CreatedAt: date + "T00:01:00Z", Model: "model-b", Status: 200})
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(dir, "ai-calls-"+date+".log")
		content := string(validA) + "\n{broken\n" + `{"createdAt":"bad","status":"invalid"}` + "\n" + `{"model":"model-a"}` + "\n" + string(validB) + "\n"
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
		files[day] = path
	}

	list, err := ListAICallLogs(model.Query{Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("ListAICallLogs failed on malformed line: %v", err)
	}
	if list.Total != fileCount*2 || len(list.Items) != 20 {
		t.Fatalf("expected %d valid rows, got total=%d len=%d", fileCount*2, list.Total, len(list.Items))
	}
	for i := 1; i < len(list.Items); i++ {
		if list.Items[i-1].CreatedAt < list.Items[i].CreatedAt {
			t.Fatalf("items not sorted newest first at %d", i)
		}
	}
	cachedCount := func() int {
		aiLogIndexCache.Lock()
		defer aiLogIndexCache.Unlock()
		return len(aiLogIndexCache.items)
	}
	if got := cachedCount(); got != aiLogIndexCacheLimit {
		t.Fatalf("expected bounded cache of %d files, got %d", aiLogIndexCacheLimit, got)
	}

	page, err := ListAICallLogs(model.Query{Page: 2, PageSize: 5})
	if err != nil || page.Total != fileCount*2 || len(page.Items) != 5 {
		t.Fatalf("unexpected page 2 result: %+v err=%v", page, err)
	}
	empty, err := ListAICallLogs(model.Query{Page: 1 << 30, PageSize: 20})
	if err != nil || empty.Total != fileCount*2 || len(empty.Items) != 0 {
		t.Fatalf("unexpected large page result: %+v err=%v", empty, err)
	}
	searched, err := ListAICallLogs(model.Query{Page: 1, PageSize: 20, Keyword: "model-a"})
	if err != nil || searched.Total != fileCount {
		t.Fatalf("keyword search should skip broken lines and match %d rows, got total=%d err=%v", fileCount, searched.Total, err)
	}
	keywordPath := filepath.Join(dir, "ai-calls-2099-01-01.log")
	keywordLine := `{"createdAt":"2026-12-21T02:00:00Z","model":"model-c","status":200,"responseBody":"{\"text\":\"needle-in-body\"}"}` + "\n"
	if err := os.WriteFile(keywordPath, []byte(keywordLine), 0644); err != nil {
		t.Fatal(err)
	}
	matchedBody, err := aiLogRows(keywordPath, "needle-in-body")
	if err != nil || len(matchedBody) != 1 {
		t.Fatalf("keyword must match raw responseBody: len=%d err=%v", len(matchedBody), err)
	}

	// 文件名最大的日期最新，aiLogFiles 倒序后 files[5] 位于首批缓存槽内。
	appendLine := `{"createdAt":"2026-12-28T00:00:00Z","model":"model-appended","status":200}` + "\n"
	newest, err := os.OpenFile(files[5], os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := newest.WriteString(appendLine); err != nil {
		newest.Close()
		t.Fatal(err)
	}
	newest.Close()
	rows, err := aiLogRows(files[5], "")
	if err != nil || len(rows) != 3 {
		t.Fatalf("updated cached file should return 3 valid rows, got len=%d err=%v", len(rows), err)
	}
	line := make([]byte, rows[2].length)
	readFile, err := os.Open(files[5])
	if err != nil {
		t.Fatal(err)
	}
	_, readErr := readFile.ReadAt(line, rows[2].offset)
	readFile.Close()
	parsed, parseErr := parseAICallLog(line)
	if readErr != nil || parseErr != nil || parsed.Model != "model-appended" {
		t.Fatalf("cached row offset mismatch: read=%v parse=%v model=%q", readErr, parseErr, parsed.Model)
	}
	if got := cachedCount(); got != aiLogIndexCacheLimit {
		t.Fatalf("updating cached file should not grow cache: %d", got)
	}
	// 未写完的半行不进入索引，补完换行后再追加读取
	f, err := os.OpenFile(files[5], os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(`{"createdAt":"2026-12-29T00:00:00Z","model":"model-half`); err != nil {
		f.Close()
		t.Fatal(err)
	}
	rows, err = aiLogRows(files[5], "")
	if err != nil || len(rows) != 3 {
		t.Fatalf("partial trailing line must not be indexed: len=%d err=%v", len(rows), err)
	}
	if _, err := f.WriteString(`-line","status":200}` + "\n"); err != nil {
		f.Close()
		t.Fatal(err)
	}
	f.Close()
	rows, err = aiLogRows(files[5], "")
	if err != nil || len(rows) != 4 || rows[3].length == 0 {
		t.Fatalf("completed line after partial write not indexed: len=%d err=%v", len(rows), err)
	}

	// 缓存满（最新 32 个文件）时读取未缓存的老文件，不得挤掉最新缓存
	if _, err := aiLogRows(files[0], ""); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadAILogIndex(files[5]); !ok {
		t.Fatal("reading an uncached old file must not evict newer cached files")
	}
	if _, ok := loadAILogIndex(files[0]); ok {
		t.Fatal("uncached old file should not displace a newer cached file")
	}

	nextDate := time.Date(2026, 12, 21+fileCount, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	next := filepath.Join(dir, "ai-calls-"+nextDate+".log")
	if err := os.WriteFile(next, []byte(appendLine), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := ListAICallLogs(model.Query{}); err != nil {
		t.Fatal(err)
	}
	_, added := loadAILogIndex(next)
	_, stale := loadAILogIndex(files[2])
	if !added || stale || cachedCount() != aiLogIndexCacheLimit {
		t.Fatal("cache must retain only the latest bounded set of files after date rollover")
	}
}
