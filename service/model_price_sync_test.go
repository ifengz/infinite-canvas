package service

import "testing"

func TestParseRelayCorePrices(t *testing.T) {
	body := `{
  "groups": [
    {
      "name": "生图",
      "rate_multiplier": 0.055,
      "models": [
        {
          "name": "gpt-image-2",
          "platform": "image",
          "effective_pricing": { "per_request_price": 0.055 }
        },
        {
          "name": "gpt-image-2",
          "platform": "image",
          "effective_pricing": { "per_request_price": 0.055 }
        },
        {
          "name": "gpt-5-sol",
          "platform": "openai",
          "effective_pricing": { "per_request_price": 0.01 }
        },
        {
          "name": "no-price",
          "platform": "image",
          "effective_pricing": { "per_request_price": 0 }
        }
      ]
    },
    {
      "name": "其他",
      "models": [
        {
          "name": "seedream",
          "platform": "image",
          "effective_pricing": { "per_request_price": 0.12 }
        }
      ]
    }
  ]
}`
	prices, err := parseRelayCorePrices(body)
	if err != nil {
		t.Fatal(err)
	}
	if len(prices) != 2 {
		t.Fatalf("解析结果 = %d 条，want 2：%v", len(prices), prices)
	}
	want := map[string]float64{"gpt-image-2": 0.055, "seedream": 0.12}
	for _, p := range prices {
		if p.UnitPrice != want[p.Model] {
			t.Errorf("%s 单价 = %v, want %v", p.Model, p.UnitPrice, want[p.Model])
		}
		if p.Provider != "relaycore" || p.Source != "auto" {
			t.Errorf("%s 来源 = %s/%s, want relaycore/auto", p.Model, p.Provider, p.Source)
		}
	}
}

func TestParseRelayCorePricesInvalid(t *testing.T) {
	for _, body := range []string{"", "not json", `{"groups":[]}`, `{"groups":[{"models":[{"name":"x","platform":"openai","effective_pricing":{"per_request_price":1}}]}]}`} {
		if _, err := parseRelayCorePrices(body); err == nil {
			t.Errorf("body %q 应返回错误", body)
		}
	}
}
