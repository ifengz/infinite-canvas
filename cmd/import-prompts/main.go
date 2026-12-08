// 一次性导入线上 88API 提示词到内网 prompts 表。
// 用法：go run ./cmd/import-prompts [-base https://img-pro.88api.net]
// 数据库配置走项目 .env / 环境变量，与后端服务保持一致。
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"gorm.io/gorm"
)

type remoteSource struct {
	ID       string
	Name     string
	Homepage string
}

var sources = []remoteSource{
	{"88api-image-prompts-nano-banana-zh", "Nano Banana", "https://glidea.github.io/banana-prompt-quicker/"},
	{"88api-image-prompts-gpt-image-zh", "GPT Image", "https://github.com/ZeroLu/awesome-gpt-image"},
	{"88api-image-prompts-gpt-image-2-zh", "GPT Image 2", "https://github.com/freestylefly/awesome-gpt-image-2"},
	{"88api-image-prompts-nano-banana-pro-zh", "Nano Banana Pro", "https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts"},
	{"88api-image-prompts-gemini-3-zh", "Gemini 3", "https://github.com/YouMind-OpenLab/awesome-gemini-3-prompts"},
	{"88api-video-prompts-veo-zh", "Veo 精选", "https://awesomevideoprompts.com/"},
	{"88api-video-prompts-seedance-zh", "Seedance 2.0 精选", "https://github.com/YouMind-OpenLab/awesome-seedance-2-prompts"},
	{"88api-video-prompts-seedance-2-5-zh", "Seedance 2.5 精选", "https://awesomevideoprompts.com/zh/models/seedance25"},
	{"88api-video-prompts-grok-zh", "Grok 精选", "https://awesomevideoprompts.com/"},
	{"88api-video-prompts-hailuo-zh", "MiniMax 精选", "https://awesomevideoprompts.com/"},
	{"88api-video-prompts-kling-zh", "可灵精选", "https://awesomevideoprompts.com/"},
	{"88api-video-prompts-wanxiang-zh", "万相精选", "https://help.aliyun.com/zh/model-studio/text-to-video-prompt"},
}

type remotePrompt struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Prompt      string   `json:"prompt"`
	Description string   `json:"description"`
	CoverURL    string   `json:"coverUrl"`
	Tags        []string `json:"tags"`
	CreatedAt   string   `json:"createdAt"`
	UpdatedAt   string   `json:"updatedAt"`
}

func main() {
	base := flag.String("base", envOr("PROMPT_SOURCE_BASE", "https://img-pro.88api.net"), "线上站点根地址")
	flag.Parse()

	if err := config.Load(); err != nil {
		fatal(err)
	}
	db, err := repository.DB()
	if err != nil {
		fatal(err)
	}

	client := &http.Client{Timeout: 180 * time.Second}
	total := 0
	for _, src := range sources {
		items, err := fetchPrompts(client, *base, src)
		if err != nil {
			fatal(fmt.Errorf("拉取 %s 失败: %w", src.ID, err))
		}
		if err := replaceCategory(db, src, items); err != nil {
			fatal(fmt.Errorf("写入 %s 失败: %w", src.ID, err))
		}
		fmt.Printf("  %-48s %5d 条\n", src.ID, len(items))
		total += len(items)
	}
	fmt.Printf("完成，共导入 %d 条提示词\n", total)
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func fetchPrompts(client *http.Client, base string, src remoteSource) ([]model.Prompt, error) {
	url := strings.TrimRight(base, "/") + "/prompts/sources/" + src.ID + ".json"
	response, err := client.Get(url)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", response.StatusCode)
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, err
	}
	var raw []remotePrompt
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}

	now := time.Now().Format(time.RFC3339)
	seen := make(map[string]bool, len(raw))
	items := make([]model.Prompt, 0, len(raw))
	for _, item := range raw {
		if item.ID == "" || seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		createdAt, updatedAt := item.CreatedAt, item.UpdatedAt
		if createdAt == "" {
			createdAt = now
		}
		if updatedAt == "" {
			updatedAt = now
		}
		coverURL := item.CoverURL
		if strings.HasPrefix(coverURL, "/") {
			coverURL = strings.TrimRight(base, "/") + coverURL
		}
		items = append(items, model.Prompt{
			ID:        item.ID,
			Title:     item.Title,
			CoverURL:  coverURL,
			Prompt:    item.Prompt,
			Tags:      item.Tags,
			Category:  src.ID,
			Preview:   item.Description,
			CreatedAt: createdAt,
			UpdatedAt: updatedAt,
		})
	}
	return items, nil
}

// replaceCategory 按分类整批替换，事务内先删后插，可重复运行。
// 分批写入避免单次 INSERT 的绑定参数超过数据库上限（Seedance 源有 4277 条）。
func replaceCategory(db *gorm.DB, src remoteSource, items []model.Prompt) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("category = ?", src.ID).Delete(&model.Prompt{}).Error; err != nil {
			return err
		}
		if len(items) == 0 {
			return nil
		}
		return tx.CreateInBatches(items, 200).Error
	})
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "错误:", err)
	os.Exit(1)
}
