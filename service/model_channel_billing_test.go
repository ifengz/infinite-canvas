package service

import (
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestChannelUpstreamCost(t *testing.T) {
	billing := func(unit string, points, perCNY, price float64) *model.ModelChannelBilling {
		return &model.ModelChannelBilling{Unit: unit, PointsPerUnit: points, PointsPerCNY: perCNY, UnitPriceCNY: price}
	}
	cases := []struct {
		name       string
		billing    *model.ModelChannelBilling
		count      int
		seconds    float64
		wantPoints float64
		wantAmount float64
		wantLabel  string
	}{
		{"按张计费乘张数", billing("image", 300, 16161.62, 0), 2, 0, 600, 0.0371, "300 点/张 × 2 = 600 点"},
		{"按秒计费乘秒数", billing("second", 30, 1000, 0), 1, 5, 150, 0.15, "30 点/秒 × 5 = 150 点"},
		{"按次计费不乘张数", billing("request", 300, 1000, 0), 3, 0, 300, 0.3, "300 点/次"},
		{"按次计费不乘秒数", billing("request", 300, 1000, 0), 1, 8, 300, 0.3, "300 点/次"},
		{"直接人民币单价", billing("image", 0, 0, 0.02), 2, 0, 0, 0.04, "¥0.0200/张 × 2 = ¥0.0400"},
		{"秒数缺失按 1 秒", billing("second", 30, 1000, 0), 1, 0, 30, 0.03, "30 点/秒"},
		{"未配置返回空", nil, 1, 0, 0, 0, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			points, amount, label := ChannelUpstreamCost(tc.billing, tc.count, tc.seconds)
			if points != tc.wantPoints || amount != tc.wantAmount || label != tc.wantLabel {
				t.Fatalf("ChannelUpstreamCost() = (%v, %v, %q), want (%v, %v, %q)", points, amount, label, tc.wantPoints, tc.wantAmount, tc.wantLabel)
			}
		})
	}
}

func TestReadUpstreamCost(t *testing.T) {
	body := []byte(`{"usage":{"credits":120.5},"cost":"8","free":0}`)
	if got, ok := ReadUpstreamCost(body, "usage.credits"); !ok || got != 120.5 {
		t.Fatalf("usage.credits = (%v, %v), want (120.5, true)", got, ok)
	}
	if got, ok := ReadUpstreamCost(body, "cost"); !ok || got != 8 {
		t.Fatalf("cost = (%v, %v), want (8, true)", got, ok)
	}
	for _, value := range []string{`0`, `"0"`} {
		if got, ok := ReadUpstreamCost([]byte(`{"cost":`+value+`}`), "cost"); !ok || got != 0 {
			t.Fatalf("explicit zero = (%v, %v)", got, ok)
		}
	}
	for _, value := range []string{`null`, `-1`, `"+Inf"`, `"NaN"`, `""`} {
		if _, ok := ReadUpstreamCost([]byte(`{"cost":`+value+`}`), "cost"); ok {
			t.Fatalf("accepted invalid cost %s", value)
		}
	}
	for _, path := range []string{"", "usage.missing", "usage.credits.deep"} {
		if _, ok := ReadUpstreamCost(body, path); ok {
			t.Fatalf("path %q should not resolve", path)
		}
	}
}

func TestNormalizeChannelBilling(t *testing.T) {
	if got := normalizeChannelBilling(nil); got != nil {
		t.Fatalf("nil billing = %+v, want nil", got)
	}
	if got := normalizeChannelBilling(&model.ModelChannelBilling{Unit: "image"}); got != nil {
		t.Fatalf("empty billing = %+v, want nil", got)
	}
	onlyPath := normalizeChannelBilling(&model.ModelChannelBilling{CostPath: " usage.credits "})
	if onlyPath == nil || onlyPath.CostPath != "usage.credits" {
		t.Fatalf("costPath-only billing = %+v, want kept", onlyPath)
	}
	unknownUnit := normalizeChannelBilling(&model.ModelChannelBilling{Unit: "minute", PointsPerUnit: 10})
	if unknownUnit == nil || unknownUnit.Unit != "request" {
		t.Fatalf("unknown unit = %+v, want request", unknownUnit)
	}
}
