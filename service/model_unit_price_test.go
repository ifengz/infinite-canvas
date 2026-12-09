package service

import (
	"context"
	"os"
	"os/exec"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestModelUnitPriceCNY(t *testing.T) {
	const marker = "MODEL_UNIT_PRICE_TEST_CHILD"
	if os.Getenv(marker) != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestModelUnitPriceCNY$", "-test.timeout=25s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated model unit price test: %v\n%s", err, output)
		}
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:", AILogDir: t.TempDir()}
	db, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection, _ := db.DB()
	connection.SetMaxOpenConns(1)
	defer connection.Close()

	// 数据库尚无价格配置时，应回退到预置价（与用户端 PublicSettings 一致）。
	if got := ModelUnitPriceCNY("gpt-image-2.6", "grsai", "", ""); got != 0.0371 {
		t.Fatalf("预置价回退 = %v, want 0.0371", got)
	}

	settings := model.Settings{Public: model.PublicSetting{ModelChannel: model.PublicModelChannelSetting{ModelPrices: []model.ModelPrice{
		{Model: "test-model", UnitPrice: 0.01},
		{Model: "test-model", Resolution: "2K", UnitPrice: 0.02},
		{Model: "test-model", Resolution: "4K", Quality: "high", UnitPrice: 0.04},
		{Model: "quality-model", Quality: "low", UnitPrice: 0.005},
		{Model: "shared-model", Provider: "grsai", UnitPrice: 0.0371},
		{Model: "shared-model", Provider: "tokenfree", UnitPrice: 0.008},
	}}}}
	if _, err := repository.SaveSettings(settings, "fixture"); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name     string
		model    string
		provider string
		size     string
		quality  string
		want     float64
	}{
		{"无匹配模型返回 0", "missing-model", "", "1024x1024", "", 0},
		{"默认单价", "test-model", "", "", "", 0.01},
		{"尺寸折算 2K", "test-model", "", "2048x2048", "", 0.02},
		{"尺寸折算 4K 高画质", "test-model", "", "4096x4096", "high", 0.04},
		{"2K 尺寸未命中高画质档退回 2K", "test-model", "", "2048x2048", "high", 0.02},
		{"仅质量档匹配", "quality-model", "", "", "low", 0.005},
		{"质量档不匹配返回 0", "quality-model", "", "", "high", 0},
		{"指定 grsai 供应商", "shared-model", "grsai", "", "", 0.0371},
		{"指定 tokenfree 供应商不串价", "shared-model", "tokenfree", "", "", 0.008},
		{"供应商大小写不敏感", "shared-model", "TokenFree", "", "", 0.008},
		{"供应商未匹配返回 0", "shared-model", "relaycore", "", "", 0},
		{"未指定供应商按首个匹配", "shared-model", "", "", "", 0.0371},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ModelUnitPriceCNY(tc.model, tc.provider, tc.size, tc.quality)
			if got != tc.want {
				t.Fatalf("ModelUnitPriceCNY(%q,%q,%q,%q) = %v, want %v", tc.model, tc.provider, tc.size, tc.quality, got, tc.want)
			}
		})
	}
}

func TestNormalizeImageResolution(t *testing.T) {
	cases := []struct {
		size    string
		quality string
		want    string
	}{
		{"1024x1024", "", "1K"},
		{"2048x2048", "", "2K"},
		{"4096x4096", "", "4K"},
		{"2048×2048", "", "2K"},
		{"2K", "", "2K"},
		{"", "high", "4K"},
		{"", "medium", "2K"},
		{"", "low", "1K"},
		{"", "auto", "1K"},
	}
	for _, tc := range cases {
		if got := normalizeImageResolution(tc.size, tc.quality); got != tc.want {
			t.Errorf("normalizeImageResolution(%q,%q) = %q, want %q", tc.size, tc.quality, got, tc.want)
		}
	}
}
