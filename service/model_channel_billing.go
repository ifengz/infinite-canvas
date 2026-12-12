package service

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

// 上游成本来源，写入生成记录后用于判断这条数字能不能直接对账。
const (
	UpstreamCostSourceActual  = "actual"
	UpstreamCostSourceChannel = "channel"
	UpstreamCostSourcePrice   = "price"
)

var billingUnitLabels = map[string]string{"image": "张", "request": "次", "second": "秒"}

// ChannelUpstreamCost 按渠道计费规则算一次生成的上游点数与人民币。
// 计费单位决定乘什么：image 乘张数，second 乘秒数，request 按一次请求算。
func ChannelUpstreamCost(billing *model.ModelChannelBilling, count int, seconds float64) (float64, float64, string) {
	if billing == nil {
		return 0, 0, ""
	}
	units := 1.0
	switch billing.Unit {
	case "image":
		units = float64(max(count, 1))
	case "second":
		units = seconds
	}
	if units <= 0 {
		units = 1
	}
	points := billing.PointsPerUnit * units
	amount := 0.0
	if billing.UnitPriceCNY > 0 {
		amount = billing.UnitPriceCNY * units
	} else if points > 0 && billing.PointsPerCNY > 0 {
		amount = points / billing.PointsPerCNY
	}
	if points <= 0 && amount <= 0 {
		return 0, 0, ""
	}
	return roundPrice(points), roundPrice(amount), billingLabel(billing, units, points, amount)
}

func billingLabel(billing *model.ModelChannelBilling, units, points, amount float64) string {
	unit := billingUnitLabels[strings.TrimSpace(billing.Unit)]
	if unit == "" {
		unit = "次"
	}
	if billing.UnitPriceCNY > 0 {
		if units > 1 {
			return fmt.Sprintf("¥%.4f/%s × %g = ¥%.4f", billing.UnitPriceCNY, unit, units, amount)
		}
		return fmt.Sprintf("¥%.4f/%s", billing.UnitPriceCNY, unit)
	}
	if units > 1 {
		return fmt.Sprintf("%g 点/%s × %g = %g 点", billing.PointsPerUnit, unit, units, points)
	}
	return fmt.Sprintf("%g 点/%s", billing.PointsPerUnit, unit)
}

// PriceUpstreamCost 全局模型成本价表兜底，返回人民币和口径文案。
func PriceUpstreamCost(modelName, provider, size, quality string, count int) (float64, string) {
	if count <= 0 {
		count = 1
	}
	amount := roundPrice(ModelUnitPriceCNY(modelName, provider, size, quality) * float64(count))
	if amount <= 0 {
		return 0, ""
	}
	if count > 1 {
		return amount, fmt.Sprintf("¥%.4f/张 × %d = ¥%.4f", amount/float64(count), count, amount)
	}
	return amount, fmt.Sprintf("¥%.4f/张", amount)
}

// ReadUpstreamCost 按点号路径从上游响应里取真实扣点，取不到返回 false。
func ReadUpstreamCost(body []byte, path string) (float64, bool) {
	path = strings.TrimSpace(path)
	if path == "" {
		return 0, false
	}
	var payload map[string]any
	if json.Unmarshal(body, &payload) != nil {
		return 0, false
	}
	var current any = payload
	for _, part := range strings.Split(path, ".") {
		record, ok := current.(map[string]any)
		if !ok {
			return 0, false
		}
		current = record[part]
	}
	switch value := current.(type) {
	case float64:
		return value, value >= 0
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return parsed, err == nil && parsed >= 0 && !math.IsInf(parsed, 0)
	}
	return 0, false
}

// ActualUpstreamCost 上游返回真实扣点时覆盖渠道估算，人民币仍按渠道汇率折算。
func ActualUpstreamCost(billing *model.ModelChannelBilling, body []byte) (float64, float64, string, bool) {
	if billing == nil {
		return 0, 0, "", false
	}
	points, ok := ReadUpstreamCost(body, billing.CostPath)
	if !ok {
		return 0, 0, "", false
	}
	return roundPrice(points), actualAmountCNY(billing, points), fmt.Sprintf("%g 点（上游实返）", points), true
}

func actualAmountCNY(billing *model.ModelChannelBilling, points float64) float64 {
	amount := 0.0
	if billing.PointsPerCNY > 0 {
		amount = points / billing.PointsPerCNY
	} else if billing.PointsPerUnit > 0 && billing.UnitPriceCNY > 0 {
		// 只配了人民币单价时，按「每单位点数」把实返点数折回单位数再乘单价。
		amount = points / billing.PointsPerUnit * billing.UnitPriceCNY
	}
	return roundPrice(amount)
}
