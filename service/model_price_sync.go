package service

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/robfig/cron/v3"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	grsaiModelsURL     = "https://grsai.com/dashboard/models"
	relayCoreSnapshot  = "https://api.relaycore.cn/api/public/transit/snapshot"
	priceAIBaseURL     = "https://priceai.cc/api-transit/models/"
	grsaiCreditsPerCNY = 16161.62 // ¥99 充值档：1,600,000 credits / 99 元
)

var (
	modelPriceSyncCron *cron.Cron
	modelPriceSyncOnce sync.Once
	modelPriceSyncMu   sync.Mutex
	modelPriceHTTP     = &http.Client{Timeout: 30 * time.Second}

	grsaiArticleRe = regexp.MustCompile(`(?s)<article\b(.*?)</article>`)
	grsaiNameRe    = regexp.MustCompile(`(?s)<h4[^>]*>([^<]+)</h4>`)
	grsaiPriceRe   = regexp.MustCompile(`¥<!-- -->\s*([0-9.]+)`)
	grsaiCreditRe  = regexp.MustCompile(`(?s)([0-9,]+)<!-- -->.*?credits`)
	grsaiImageRe   = regexp.MustCompile(`gpt-image|nano-banana`)
	relayPriceRe   = regexp.MustCompile(`"name":"([^"]+)","platform":"image".*?"per_request_price":([0-9.]+)`)
	priceAIRowRe   = regexp.MustCompile(`(?s)aria-label="([^"]*TokenFree[^"]*)".*?¥([0-9.]+)/次`)
	priceAILabelRe = regexp.MustCompile(`TokenFree\s+([^（]+)（([0-9.]+)/张）`)
)

var priceAIModels = []string{
	"gpt-image-2",
	"gpt-image-2-5-flare",
	"gpt-image-2-5-sunburst",
	"nano-banana-2",
	"nano-banana-pro",
}

func StartModelPriceSyncScheduler() {
	modelPriceSyncOnce.Do(func() {
		// 容器默认 UTC，用户要的 09:00 是北京时间。
		modelPriceSyncCron = cron.New(cron.WithLocation(time.FixedZone("Asia/Shanghai", 8*60*60)))
		modelPriceSyncCron.Start()
	})
	RefreshModelPriceSyncScheduler()
}

func RefreshModelPriceSyncScheduler() {
	modelPriceSyncMu.Lock()
	defer modelPriceSyncMu.Unlock()
	if modelPriceSyncCron == nil {
		return
	}
	for _, entry := range modelPriceSyncCron.Entries() {
		modelPriceSyncCron.Remove(entry.ID)
	}
	settings, err := repository.GetSettings()
	if err != nil {
		log.Printf("load model price sync setting failed err=%v", err)
		return
	}
	setting := normalizeModelPriceSyncSetting(settings.Private.ModelPriceSync)
	if setting.Enabled == nil || !*setting.Enabled {
		return
	}
	if _, err := modelPriceSyncCron.AddFunc(setting.Cron, SyncModelPricesFromUpstream); err != nil {
		log.Printf("add model price sync cron failed cron=%s err=%v", setting.Cron, err)
	}
}

func SyncModelPricesFromUpstream() {
	log.Printf("scheduled model price sync start")
	if err := SyncModelPricesFromUpstreamWithLock(); err != nil {
		log.Printf("scheduled model price sync failed err=%v", err)
		return
	}
	log.Printf("scheduled model price sync done")
}

func SyncModelPricesFromUpstreamWithLock() error {
	modelPriceSyncMu.Lock()
	defer modelPriceSyncMu.Unlock()
	return syncModelPricesFromUpstream()
}

func fetchURL(url string) (string, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; InfiniteCanvas/1.0)")
	req.Header.Set("Accept", "text/html,application/json;q=0.9,*/*;q=0.8")
	resp, err := modelPriceHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	return string(body), nil
}

func fetchGrsaiPrices() ([]model.ModelPrice, error) {
	html, err := fetchURL(grsaiModelsURL)
	if err != nil {
		return nil, err
	}
	articles := grsaiArticleRe.FindAllStringSubmatch(html, -1)
	prices := make([]model.ModelPrice, 0, len(articles))
	for _, article := range articles {
		nameMatch := grsaiNameRe.FindStringSubmatch(article[1])
		priceMatch := grsaiPriceRe.FindStringSubmatch(article[1])
		creditMatch := grsaiCreditRe.FindStringSubmatch(article[1])
		if nameMatch == nil || priceMatch == nil || creditMatch == nil {
			continue
		}
		name := strings.TrimSpace(nameMatch[1])
		if !grsaiImageRe.MatchString(name) {
			continue
		}
		credits, err := strconv.ParseFloat(strings.ReplaceAll(creditMatch[1], ",", ""), 64)
		if err != nil || credits <= 0 {
			continue
		}
		prices = append(prices, model.ModelPrice{
			Model:     name,
			Provider:  "grsai",
			UnitPrice: roundPrice(credits / grsaiCreditsPerCNY),
			Source:    model.ModelPriceSourceAuto,
		})
	}
	if len(prices) == 0 {
		return nil, fmt.Errorf("grsai 页面未解析到图片模型价格")
	}
	return prices, nil
}

func fetchRelayCorePrices() ([]model.ModelPrice, error) {
	body, err := fetchURL(relayCoreSnapshot)
	if err != nil {
		return nil, err
	}
	matches := relayPriceRe.FindAllStringSubmatch(body, -1)
	prices := make([]model.ModelPrice, 0, len(matches))
	seen := map[string]bool{}
	for _, match := range matches {
		name := strings.TrimSpace(match[1])
		if seen[name] {
			continue
		}
		value, err := strconv.ParseFloat(match[2], 64)
		if err != nil || value <= 0 {
			continue
		}
		seen[name] = true
		prices = append(prices, model.ModelPrice{
			Model:     name,
			Provider:  "relaycore",
			UnitPrice: roundPrice(value),
			Source:    model.ModelPriceSourceAuto,
		})
	}
	if len(prices) == 0 {
		return nil, fmt.Errorf("RelayCore 快照未解析到图片模型价格")
	}
	return prices, nil
}

func fetchTokenFreePrices() ([]model.ModelPrice, error) {
	prices := make([]model.ModelPrice, 0, len(priceAIModels))
	for _, slug := range priceAIModels {
		html, err := fetchURL(priceAIBaseURL + slug)
		if err != nil {
			continue
		}
		row := priceAIRowRe.FindStringSubmatch(html)
		if len(row) < 3 {
			continue
		}
		label := priceAILabelRe.FindStringSubmatch(row[1])
		if len(label) < 3 {
			continue
		}
		value, err := strconv.ParseFloat(label[2], 64)
		if err != nil || value <= 0 {
			continue
		}
		prices = append(prices, model.ModelPrice{
			Model:     priceAIModelName(slug),
			Provider:  "tokenfree",
			UnitPrice: roundPrice(value),
			Source:    model.ModelPriceSourceAuto,
		})
	}
	if len(prices) == 0 {
		return nil, fmt.Errorf("PriceAI 未解析到 TokenFree 图片模型价格")
	}
	return prices, nil
}

func priceAIModelName(slug string) string {
	for _, item := range []struct{ slug, name string }{
		{"gpt-image-2", "gpt-image-2"},
		{"gpt-image-2-5-flare", "gpt-image-2.5-flare"},
		{"gpt-image-2-5-sunburst", "gpt-image-2.5-sunburst"},
		{"nano-banana-2", "nano-banana-2"},
		{"nano-banana-pro", "nano-banana-pro"},
	} {
		if item.slug == slug {
			return item.name
		}
	}
	return slug
}

func roundPrice(value float64) float64 {
	return float64(int(value*10000+0.5)) / 10000
}

// modelPriceKey 是价格行的唯一身份，同名模型不同供应商不能互相覆盖。
func modelPriceKey(item model.ModelPrice) string {
	return item.Model + "|" + item.Provider + "|" + item.Resolution + "|" + item.Quality
}

func syncModelPricesFromUpstream() error {
	settings, err := repository.GetSettings()
	if err != nil {
		return err
	}

	fetchers := []struct {
		name string
		fn   func() ([]model.ModelPrice, error)
	}{
		{"grsai", fetchGrsaiPrices},
		{"relaycore", fetchRelayCorePrices},
		{"tokenfree", fetchTokenFreePrices},
	}
	fetched := make([]model.ModelPrice, 0)
	notes := make([]string, 0, len(fetchers))
	succeeded := map[string]bool{}
	for _, fetcher := range fetchers {
		items, err := fetcher.fn()
		if err != nil {
			notes = append(notes, fetcher.name+": 失败")
			continue
		}
		succeeded[fetcher.name] = true
		fetched = append(fetched, items...)
		notes = append(notes, fmt.Sprintf("%s: %d 条", fetcher.name, len(items)))
	}
	if len(fetched) == 0 {
		return fmt.Errorf("所有上游均拉取失败，保留原价格")
	}

	manual := make([]model.ModelPrice, 0)
	manualKeys := map[string]bool{}
	for _, item := range settings.Public.ModelChannel.ModelPrices {
		if item.Source == model.ModelPriceSourceAuto {
			continue
		}
		manual = append(manual, item)
		manualKeys[modelPriceKey(item)] = true
	}
	// 某个上游拉取失败时，保留它原来的自动价格，不要把整个供应商清空。
	for _, item := range settings.Public.ModelChannel.ModelPrices {
		if item.Source != model.ModelPriceSourceAuto || succeeded[item.Provider] {
			continue
		}
		if manualKeys[modelPriceKey(item)] {
			continue
		}
		manual = append(manual, item)
		manualKeys[modelPriceKey(item)] = true
	}

	current := now()
	for _, item := range fetched {
		item.UpdatedAt = current
		if manualKeys[modelPriceKey(item)] {
			continue
		}
		manual = append(manual, item)
	}

	settings.Public.ModelChannel.ModelPrices = normalizeModelPrices(manual)
	settings.Private.ModelPriceSync.LastSyncAt = current
	settings.Private.ModelPriceSync.LastSyncNote = strings.Join(notes, "；")
	_, err = repository.SaveSettings(settings, current)
	return err
}
