package service

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/robfig/cron/v3"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	aiLogRequestTextLimit = 256 * 1024
	aiLogErrorTextLimit   = 16 * 1024
	aiLogScannerMax       = 16 * 1024 * 1024
	defaultAILogCron      = "0 3 * * *"
	defaultAILogRetention = 14
)

var (
	htmlTagPattern        = regexp.MustCompile(`(?s)<[^>]+>`)
	whitespacePattern     = regexp.MustCompile(`\s+`)
	longDataURLPattern    = regexp.MustCompile(`data:image/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]{512,}`)
	longBase64TextPattern = regexp.MustCompile(`"[A-Za-z0-9+/=]{512,}"`)

	aiLogCleanupCron *cron.Cron
	aiLogCleanupOnce sync.Once
	aiLogCleanupMu   sync.Mutex
)

type AICallLogInput struct {
	UserID          string                     `json:"userId"`
	UserDisplayName string                     `json:"userDisplayName"`
	Endpoint        string                     `json:"endpoint"`
	Method          string                     `json:"method"`
	Model           string                     `json:"model"`
	ChannelID       string                     `json:"channelId"`
	ChannelName     string                     `json:"channelName"`
	Status          int                        `json:"status"`
	DurationMs      int64                      `json:"durationMs"`
	Credits         float64                    `json:"credits"`
	RequestBody     string                     `json:"requestBody"`
	ResponseBody    string                     `json:"responseBody"`
	Error           string                     `json:"error"`
	OutcomeKnown    bool                       `json:"-"`
	ClientReported  bool                       `json:"-"`
	MediaTask       bool                       `json:"-"`
	Unsettled       bool                       `json:"-"`
	StreamPoints    *float64                   `json:"-"`
	Billing         *model.ModelChannelBilling `json:"-"`
}

func SaveAICallLog(input AICallLogInput) {
	responseBody := normalizeAICallResponseLog(input.ResponseBody, input.Error)
	failed := strings.TrimSpace(input.Error) != ""
	failure := &failed
	if input.OutcomeKnown {
		failure = nil
	}
	errorText := normalizeAICallErrorLog(input.Error, input.ResponseBody, failure)
	item := model.AICallLog{
		ID:              uuid.NewString(),
		UserID:          strings.TrimSpace(input.UserID),
		UserDisplayName: strings.TrimSpace(input.UserDisplayName),
		Endpoint:        strings.TrimSpace(input.Endpoint),
		Method:          strings.TrimSpace(input.Method),
		Model:           strings.TrimSpace(input.Model),
		ChannelID:       strings.TrimSpace(input.ChannelID),
		ChannelName:     strings.TrimSpace(input.ChannelName),
		Status:          input.Status,
		Failed:          failed,
		DurationMs:      input.DurationMs,
		Credits:         normalizeCredits(input.Credits),
		RequestBody:     truncateLogText(input.RequestBody, aiLogRequestTextLimit),
		ResponseBody:    responseBody,
		Error:           truncateLogText(errorText, aiLogErrorTextLimit),
		CreatedAt:       now(),
		ClientReported:  input.ClientReported,
		MediaTask:       input.MediaTask,
	}
	if isTextCall(item) && input.Billing != nil {
		points := input.StreamPoints
		if points == nil {
			if value, ok := ReadUpstreamCost([]byte(input.ResponseBody), input.Billing.CostPath); ok {
				points = &value
			}
		}
		if points != nil {
			item.UpstreamPoints, item.AmountCNY, item.CostSource = roundPrice(*points), actualAmountCNY(input.Billing, *points), UpstreamCostSourceActual
		} else if !failed && !input.Unsettled && item.Status >= 200 && item.Status < 300 && input.Billing.Unit == "request" {
			if points, amount, label := ChannelUpstreamCost(input.Billing, 1, 0); label != "" {
				item.UpstreamPoints, item.AmountCNY, item.CostSource = points, amount, UpstreamCostSourceChannel
			}
		}
	}
	if err := appendAICallLog(item); err != nil {
		log.Printf("write ai call log failed err=%v", err)
	}
}

func ListAICallLogs(q model.Query) (model.AICallLogList, error) {
	q.Normalize()
	files, err := aiLogFiles()
	if err != nil {
		return model.AICallLogList{}, err
	}
	keyword := strings.ToLower(strings.TrimSpace(q.Keyword))
	var rows []aiLogRow
	for _, file := range files {
		matches, err := aiLogRows(file, keyword)
		if err != nil {
			return model.AICallLogList{}, err
		}
		rows = append(rows, matches...)
	}
	if q.Page-1 > len(rows)/q.PageSize {
		return model.AICallLogList{Items: []model.AICallLog{}, Total: len(rows)}, nil
	}
	sort.SliceStable(rows, func(i, j int) bool {
		return rows[i].createdAt > rows[j].createdAt
	})
	start := q.Offset()
	page := rows[start:min(start+q.PageSize, len(rows))]
	items := make([]model.AICallLog, len(page))
	for i, row := range page {
		file, err := os.Open(row.path)
		if err != nil {
			return model.AICallLogList{}, err
		}
		line := make([]byte, row.length)
		_, err = file.ReadAt(line, row.offset)
		file.Close()
		if err != nil {
			return model.AICallLogList{}, err
		}
		items[i], err = parseAICallLog(line)
		if err != nil {
			return model.AICallLogList{}, err
		}
	}
	return model.AICallLogList{Items: items, Total: len(rows)}, nil
}

func DeleteAICallLogsOlderThan(days int) (int, error) {
	if days <= 0 {
		days = 7
	}
	cutoff := time.Now().AddDate(0, 0, -days)
	files, err := aiLogFiles()
	if err != nil {
		return 0, err
	}
	removed := 0
	for _, file := range files {
		fileDate, ok := aiLogFileDate(file)
		if !ok || !fileDate.Before(startOfDay(cutoff)) {
			continue
		}
		if err := os.Remove(file); err != nil {
			return removed, err
		}
		removed++
	}
	if removed > 0 {
		clearAILogIndexCache()
	}
	return removed, nil
}

func StartAILogCleanupScheduler() {
	aiLogCleanupOnce.Do(func() {
		aiLogCleanupCron = cron.New()
		aiLogCleanupCron.Start()
	})
	RefreshAILogCleanupScheduler()
}

func RefreshAILogCleanupScheduler() {
	aiLogCleanupMu.Lock()
	defer aiLogCleanupMu.Unlock()
	if aiLogCleanupCron == nil {
		return
	}
	for _, entry := range aiLogCleanupCron.Entries() {
		aiLogCleanupCron.Remove(entry.ID)
	}
	settings, err := repository.GetSettings()
	if err != nil {
		log.Printf("load ai log cleanup setting failed err=%v", err)
		return
	}
	setting := normalizeAILogCleanupSetting(settings.Private.AILog.Cleanup)
	if setting.Enabled == nil || !*setting.Enabled {
		return
	}
	if _, err := aiLogCleanupCron.AddFunc(setting.Cron, func() {
		removed, err := DeleteAICallLogsOlderThan(setting.RetentionDays)
		if err != nil {
			log.Printf("scheduled ai log cleanup failed err=%v", err)
			return
		}
		log.Printf("scheduled ai log cleanup done removedFiles=%d retentionDays=%d", removed, setting.RetentionDays)
	}); err != nil {
		log.Printf("add ai log cleanup cron failed cron=%s err=%v", setting.Cron, err)
	}
}

func normalizeAILogCleanupSetting(setting model.AILogCleanupSetting) model.AILogCleanupSetting {
	if setting.Cron == "" {
		setting.Cron = defaultAILogCron
	}
	if setting.RetentionDays <= 0 {
		setting.RetentionDays = defaultAILogRetention
	}
	if setting.Enabled == nil {
		enabled := false
		setting.Enabled = &enabled
	}
	return setting
}

func normalizeAILogSetting(setting model.AILogSetting) model.AILogSetting {
	setting.Cleanup = normalizeAILogCleanupSetting(setting.Cleanup)
	if setting.LocalDirectReportEnabled == nil {
		enabled := false
		setting.LocalDirectReportEnabled = &enabled
	}
	return setting
}

func LocalDirectAILogEnabled() bool {
	settings, err := repository.GetSettings()
	if err != nil {
		log.Printf("load local direct ai log setting failed err=%v", err)
		return false
	}
	setting := normalizeAILogSetting(settings.Private.AILog)
	return setting.LocalDirectReportEnabled != nil && *setting.LocalDirectReportEnabled
}

func appendAICallLog(item model.AICallLog) error {
	dir := strings.TrimSpace(config.Cfg.AILogDir)
	if dir == "" {
		dir = filepath.Join("data", "logs", "ai-calls")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	filePath := filepath.Join(dir, fmt.Sprintf("ai-calls-%s.log", time.Now().Format("2006-01-02")))
	file, err := os.OpenFile(filePath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		return err
	}
	defer file.Close()
	encoded, err := json.Marshal(item)
	if err != nil {
		return err
	}
	log.New(file, "", 0).Println(string(encoded))
	return nil
}

// 按文件缓存行位置，列表只解析当页正文。全文搜索直接匹配原始字段，避免逐行格式化。
type aiLogRow struct {
	path, createdAt string
	offset          int64
	length          int
}

type aiLogIndex struct {
	info os.FileInfo
	size int64 // 已索引到的字节偏移，只到完整换行处
	rows []aiLogRow
}

// 只常驻最新一批文件索引（覆盖默认 14 天保留期）；索引行只存路径、时间和偏移，不存日志正文。
const aiLogIndexCacheLimit = 32

var aiLogIndexCache = struct {
	sync.Mutex
	items map[string]aiLogIndex
}{items: make(map[string]aiLogIndex)}

func loadAILogIndex(path string) (aiLogIndex, bool) {
	aiLogIndexCache.Lock()
	defer aiLogIndexCache.Unlock()
	index, ok := aiLogIndexCache.items[path]
	return index, ok
}

func storeAILogIndex(path string, index aiLogIndex) {
	aiLogIndexCache.Lock()
	defer aiLogIndexCache.Unlock()
	if _, exists := aiLogIndexCache.items[path]; !exists && len(aiLogIndexCache.items) >= aiLogIndexCacheLimit {
		oldest := path
		for cached := range aiLogIndexCache.items {
			oldest = min(oldest, cached)
		}
		if path <= oldest {
			return
		}
		delete(aiLogIndexCache.items, oldest)
	}
	aiLogIndexCache.items[path] = index
}

func clearAILogIndexCache() {
	aiLogIndexCache.Lock()
	defer aiLogIndexCache.Unlock()
	aiLogIndexCache.items = make(map[string]aiLogIndex)
}

func aiLogRows(path, keyword string) ([]aiLogRow, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if keyword == "" {
		if index, ok := loadAILogIndex(path); ok && os.SameFile(info, index.info) {
			if info.Size() == index.size {
				return index.rows, nil
			}
			if info.Size() > index.size {
				// 日志按追加写入：只扫上次索引之后的新增字节，避免每次全量重读当天日志
				newRows, size, err := scanAILogRows(io.NewSectionReader(file, index.size, info.Size()-index.size), path, index.size, "")
				if err != nil {
					return nil, err
				}
				rows := append(append([]aiLogRow(nil), index.rows...), newRows...)
				storeAILogIndex(path, aiLogIndex{info, size, rows})
				return rows, nil
			}
		}
	}
	rows, size, err := scanAILogRows(io.NewSectionReader(file, 0, info.Size()), path, 0, keyword)
	if err != nil {
		return nil, err
	}
	if keyword == "" {
		storeAILogIndex(path, aiLogIndex{info, size, rows})
	}
	return rows, nil
}

func scanAILogRows(r io.Reader, path string, offset int64, keyword string) ([]aiLogRow, int64, error) {
	reader := bufio.NewReaderSize(r, 256*1024)
	var rows []aiLogRow
	invalid := 0
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) == 0 || line[len(line)-1] != '\n' {
			if err != nil && err != io.EOF {
				return nil, 0, err
			}
			// 文件尾未写完的半行不推进偏移，等下次换行落盘后再索引
			if invalid > 0 {
				log.Printf("ai log index skipped invalid rows file=%s count=%d", filepath.Base(path), invalid)
			}
			return rows, offset, nil
		}
		raw := bytes.TrimRight(line, "\r\n")
		if len(bytes.TrimSpace(raw)) > 0 {
			var item model.AICallLog
			if json.Unmarshal(raw, &item) != nil || item.CreatedAt == "" {
				invalid++
			} else if keyword == "" || aiLogMatchesKeyword(item, keyword) {
				rows = append(rows, aiLogRow{path, item.CreatedAt, offset, len(raw)})
			}
		}
		offset += int64(len(line))
	}
}

func parseAICallLog(line []byte) (model.AICallLog, error) {
	var item model.AICallLog
	if err := json.Unmarshal(line, &item); err != nil {
		return item, err
	}
	normalizeLogEntry(&item)
	return item, nil
}

func normalizeLogEntry(item *model.AICallLog) {
	item.ResponseBody = normalizeAICallResponseLog(item.ResponseBody, item.Error)
	item.Error = normalizeAICallErrorLog(item.Error, item.ResponseBody, nil)
}

func aiLogFiles() ([]string, error) {
	dir := strings.TrimSpace(config.Cfg.AILogDir)
	if dir == "" {
		dir = filepath.Join("data", "logs", "ai-calls")
	}
	files, err := filepath.Glob(filepath.Join(dir, "ai-calls-*.log"))
	if err != nil {
		return nil, err
	}
	sort.Sort(sort.Reverse(sort.StringSlice(files)))
	return files, nil
}

func aiLogFileDate(filePath string) (time.Time, bool) {
	name := filepath.Base(filePath)
	value := strings.TrimSuffix(strings.TrimPrefix(name, "ai-calls-"), ".log")
	parsed, err := time.ParseInLocation("2006-01-02", value, time.Local)
	return parsed, err == nil
}

func startOfDay(value time.Time) time.Time {
	year, month, day := value.Date()
	return time.Date(year, month, day, 0, 0, 0, 0, value.Location())
}

func aiLogMatchesKeyword(item model.AICallLog, keyword string) bool {
	fields := []string{item.UserID, item.UserDisplayName, item.Endpoint, item.Method, item.Model, item.ChannelID, item.ChannelName, item.RequestBody, item.ResponseBody, item.Error, strconv.Itoa(item.Status)}
	for _, field := range fields {
		if strings.Contains(strings.ToLower(field), keyword) {
			return true
		}
	}
	return false
}

func normalizeAICallResponseLog(responseBody string, errorMessage string) string {
	responseBody = strings.TrimSpace(responseBody)
	if responseBody == "" {
		return ""
	}
	formatted := formatAICallLogPayload(responseBody)
	reason := extractAICallFailureReason(errorMessage, nil)
	if reason == "" {
		reason = extractAICallFailureReason(responseBody, nil)
	}
	if reason == "" {
		return formatted
	}
	if strings.HasPrefix(formatted, "失败原因:") {
		return formatted
	}
	return "失败原因: " + reason + "\n\n原始返回:\n" + formatted
}

func normalizeAICallErrorLog(errorMessage string, responseBody string, failed *bool) string {
	if reason := extractAICallFailureReason(errorMessage, nil); reason != "" {
		return reason
	}
	if reason := extractAICallFailureReason(responseBody, failed); reason != "" {
		return reason
	}
	return cleanPlainLogText(errorMessage)
}

func formatAICallLogPayload(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	var payload any
	if err := json.Unmarshal([]byte(raw), &payload); err == nil {
		redactLargeLogStrings(&payload)
		if encoded, err := json.MarshalIndent(payload, "", "  "); err == nil {
			return string(encoded)
		}
	}
	if strings.Contains(raw, "\ndata:") || strings.HasPrefix(raw, "data:") || strings.Contains(raw, "\nevent:") || strings.HasPrefix(raw, "event:") {
		return formatEventStreamLog(raw)
	}
	return redactLargePlainLogText(raw)
}

func formatEventStreamLog(raw string) string {
	lines := strings.Split(raw, "\n")
	formatted := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "data:") {
			formatted = append(formatted, redactLargePlainLogText(line))
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
		if data == "" || data == "[DONE]" {
			formatted = append(formatted, line)
			continue
		}
		var payload any
		if err := json.Unmarshal([]byte(data), &payload); err != nil {
			formatted = append(formatted, redactLargePlainLogText(line))
			continue
		}
		redactLargeLogStrings(&payload)
		encoded, err := json.Marshal(payload)
		if err != nil {
			formatted = append(formatted, redactLargePlainLogText(line))
			continue
		}
		formatted = append(formatted, "data: "+string(encoded))
	}
	return strings.TrimSpace(strings.Join(formatted, "\n"))
}

func extractAICallFailureReason(raw string, failed *bool) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	var payload any
	if err := json.Unmarshal([]byte(raw), &payload); err == nil {
		reasons := []string{}
		collectAICallFailureReasons(payload, &reasons, failed)
		return strings.Join(dedupeStrings(reasons), "；")
	}
	cleaned := cleanPlainLogText(raw)
	if cleaned == "" || looksLikeSuccessfulLogText(cleaned) {
		return ""
	}
	return cleaned
}

func collectAICallFailureReasons(value any, reasons *[]string, failed *bool) {
	switch typed := value.(type) {
	case map[string]any:
		if message := stringField(typed, "message"); message != "" {
			*reasons = append(*reasons, message)
		}
		if message := stringField(typed, "msg"); message != "" {
			*reasons = append(*reasons, message)
		}
		if detail := stringField(typed, "detail"); detail != "" {
			*reasons = append(*reasons, detail)
		}
		if reason := stringField(typed, "reason"); reason != "" {
			*reasons = append(*reasons, reason)
		}
		if errValue, ok := typed["error"]; ok && errValue != nil {
			before := len(*reasons)
			if message, ok := errValue.(string); ok && strings.TrimSpace(message) != "" {
				*reasons = append(*reasons, strings.TrimSpace(message))
			} else {
				collectAICallFailureReasons(errValue, reasons, failed)
			}
			if failed != nil && len(*reasons) > before {
				*failed = true
			}
		}
		status := strings.ToLower(stringField(typed, "status"))
		typeName := stringField(typed, "type")
		if status == "failed" || status == "incomplete" || status == "cancelled" || status == "canceled" {
			if failed != nil {
				*failed = true
			}
			if typeName == "image_generation_call" {
				*reasons = append(*reasons, "Responses 图像生成调用失败：image_generation_call 状态为 "+status+"，接口未返回具体错误原因")
			} else if typeName != "" {
				*reasons = append(*reasons, typeName+" 状态为 "+status)
			} else {
				*reasons = append(*reasons, "状态为 "+status)
			}
		}
		for key, item := range typed {
			if key == "instructions" || key == "prompt" || key == "requestBody" || key == "responseBody" {
				continue
			}
			collectAICallFailureReasons(item, reasons, failed)
		}
	case []any:
		for _, item := range typed {
			collectAICallFailureReasons(item, reasons, failed)
		}
	}
}

func stringField(values map[string]any, key string) string {
	value, ok := values[key]
	if !ok || value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return strings.TrimSpace(typed)
	case float64:
		if typed == float64(int64(typed)) {
			return strconv.FormatInt(int64(typed), 10)
		}
		return strconv.FormatFloat(typed, 'f', -1, 64)
	default:
		return ""
	}
}

func dedupeStrings(values []string) []string {
	seen := map[string]bool{}
	result := []string{}
	for _, value := range values {
		value = cleanPlainLogText(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		result = append(result, value)
	}
	return result
}

func cleanPlainLogText(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	value = longDataURLPattern.ReplaceAllString(value, "[redacted image data]")
	value = longBase64TextPattern.ReplaceAllString(value, `"[redacted large base64/string]"`)
	value = html.UnescapeString(htmlTagPattern.ReplaceAllString(value, " "))
	value = whitespacePattern.ReplaceAllString(value, " ")
	value = strings.TrimSpace(value)
	if len(value) > aiLogErrorTextLimit {
		return value[:aiLogErrorTextLimit] + "\n... [truncated]"
	}
	return value
}

func redactLargePlainLogText(value string) string {
	value = longDataURLPattern.ReplaceAllString(value, "[redacted image data]")
	value = longBase64TextPattern.ReplaceAllString(value, `"[redacted large base64/string]"`)
	return strings.TrimSpace(value)
}

func redactLargeLogStrings(value *any) {
	switch typed := (*value).(type) {
	case map[string]any:
		for key, item := range typed {
			if text, ok := item.(string); ok && isLargeLogString(text) {
				typed[key] = fmt.Sprintf("[redacted large string len=%d]", len(text))
				continue
			}
			redactLargeLogStrings(&item)
			typed[key] = item
		}
	case []any:
		for index, item := range typed {
			redactLargeLogStrings(&item)
			typed[index] = item
		}
	}
}

func isLargeLogString(value string) bool {
	if strings.HasPrefix(value, "data:image/") {
		return true
	}
	return len(value) > 4096 && looksLikeLogBase64(value)
}

func looksLikeLogBase64(value string) bool {
	for _, char := range value[:min(len(value), 256)] {
		if !(char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' || char >= '0' && char <= '9' || char == '+' || char == '/' || char == '=') {
			return false
		}
	}
	return true
}

func looksLikeSuccessfulLogText(value string) bool {
	lower := strings.ToLower(value)
	return !strings.Contains(lower, "error") &&
		!strings.Contains(lower, "failed") &&
		!strings.Contains(lower, "fail") &&
		!strings.Contains(lower, "timeout") &&
		!strings.Contains(lower, "stream_read_error") &&
		!strings.Contains(lower, "502") &&
		!strings.Contains(lower, "500") &&
		!strings.Contains(lower, "429") &&
		!strings.Contains(lower, "401") &&
		!strings.Contains(lower, "403")
}

func truncateLogText(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len(value) <= limit {
		return value
	}
	return value[:limit] + "\n... [truncated]"
}
