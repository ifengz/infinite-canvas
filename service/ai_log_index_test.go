package service

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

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

	files := make([]string, 6)
	for day := 0; day < 6; day++ {
		date := fmt.Sprintf("2026-12-%02d", 21+day)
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
	if list.Total != 12 || len(list.Items) != 12 {
		t.Fatalf("expected 12 valid rows, got total=%d len=%d", list.Total, len(list.Items))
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
	if err != nil || page.Total != 12 || len(page.Items) != 5 {
		t.Fatalf("unexpected page 2 result: %+v err=%v", page, err)
	}
	empty, err := ListAICallLogs(model.Query{Page: 1 << 30, PageSize: 20})
	if err != nil || empty.Total != 12 || len(empty.Items) != 0 {
		t.Fatalf("unexpected large page result: %+v err=%v", empty, err)
	}
	searched, err := ListAICallLogs(model.Query{Page: 1, PageSize: 20, Keyword: "model-a"})
	if err != nil || searched.Total != 6 {
		t.Fatalf("keyword search should skip broken lines and match 6 rows, got total=%d err=%v", searched.Total, err)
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
	next := filepath.Join(dir, "ai-calls-2026-12-28.log")
	if err := os.WriteFile(next, []byte(appendLine), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := ListAICallLogs(model.Query{}); err != nil {
		t.Fatal(err)
	}
	_, added := loadAILogIndex(next)
	_, stale := loadAILogIndex(files[2])
	if !added || stale || cachedCount() != aiLogIndexCacheLimit {
		t.Fatal("cache must retain the latest four files after date rollover")
	}
}
