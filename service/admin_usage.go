package service

import (
	"bufio"
	"encoding/json"
	"errors"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func isTextCall(item model.AICallLog) bool {
	if item.ClientReported || item.MediaTask || item.Method != "POST" {
		return false
	}
	switch item.Endpoint {
	case "/chat/completions", "/responses", "/agent-skills/draft", "/workflows/agent-draft":
		return true
	}
	return false
}

func AdminUsage(query model.Query) ([]model.UsageSummary, error) {
	from, startErr := time.Parse(time.DateOnly, query.From)
	to, endErr := time.Parse(time.DateOnly, query.To)
	if startErr != nil || endErr != nil || from.After(to) {
		return nil, errors.New("请选择有效的日期范围")
	}
	records, err := repository.TaskUsage(query.From, to.AddDate(0, 0, 1).Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	groups := map[model.UsageGroup]*model.UsageSummary{}
	add := func(row model.UsageRecord) {
		group := groups[row.UsageGroup]
		if group == nil {
			group = &model.UsageSummary{UsageGroup: row.UsageGroup}
			groups[row.UsageGroup] = group
		}
		group.Count++
		switch {
		case row.CostSource == UpstreamCostSourceActual && (row.AmountCNY > 0 || row.UpstreamPoints == 0):
			group.ActualCount++
			group.Actual = roundPrice(group.Actual + row.AmountCNY)
		case row.Status == "completed" && row.AmountCNY > 0 && (row.CostSource == UpstreamCostSourceChannel || row.CostSource == UpstreamCostSourcePrice):
			group.EstimatedCount++
			group.Estimated = roundPrice(group.Estimated + row.AmountCNY)
		}
	}
	for _, record := range records {
		record.Date, _, _ = strings.Cut(record.Date, "T")
		if _, err := time.Parse(time.DateOnly, record.Date); err != nil {
			return nil, err
		}
		add(record)
	}
	files, err := aiLogFiles()
	if err != nil {
		return nil, err
	}
	for _, file := range files {
		date, ok := aiLogFileDate(file)
		if !ok || date.Format(time.DateOnly) < query.From || date.Format(time.DateOnly) > query.To {
			continue
		}
		if err := readTextUsage(file, add); err != nil {
			return nil, err
		}
	}
	rows := make([]model.UsageSummary, 0, len(groups))
	for _, group := range groups {
		rows = append(rows, *group)
	}
	sort.Slice(rows, func(left, right int) bool {
		if rows[left].Date != rows[right].Date {
			return rows[left].Date > rows[right].Date
		}
		return rows[left].Count > rows[right].Count
	})
	return rows, nil
}

func readTextUsage(path string, add func(model.UsageRecord)) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 64*1024), aiLogScannerMax)
	for scanner.Scan() {
		var item model.AICallLog
		if err := json.Unmarshal(scanner.Bytes(), &item); err != nil {
			return err
		}
		if !isTextCall(item) {
			continue
		}
		stamp, err := time.Parse(time.RFC3339, item.CreatedAt)
		if err != nil {
			return err
		}
		row := model.UsageRecord{
			UsageGroup: model.UsageGroup{Date: stamp.Format(time.DateOnly), Kind: "文本", UserID: item.UserID, UserDisplayName: item.UserDisplayName, ChannelID: item.ChannelID, ChannelName: item.ChannelName, Model: item.Model},
			CostSource: item.CostSource, AmountCNY: item.AmountCNY, UpstreamPoints: item.UpstreamPoints,
		}
		if !item.Failed && item.Status >= 200 && item.Status < 300 {
			row.Status = "completed"
		}
		add(row)
	}
	return scanner.Err()
}
