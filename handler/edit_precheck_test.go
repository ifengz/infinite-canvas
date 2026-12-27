package handler

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestUpstreamAIErrorCode(t *testing.T) {
	for _, item := range []struct {
		input string
		want  string
	}{
		{`{"error":{"code":"model_not_found"}}`, "model_not_found"},
		{`{"error":{"type":"model_not_found","code":"invalid_request_error"}}`, "model_not_found"},
		{`{"error":{"type":"insufficient_quota"}}`, "insufficient_quota"},
		{`{"error":{"code":"invalid_api_key"}}`, ""},
		{`not-json`, ""},
	} {
		if got := upstreamAIErrorCode([]byte(item.input)); got != item.want {
			t.Fatalf("upstreamAIErrorCode(%s) = %q, want %q", item.input, got, item.want)
		}
	}
}

func TestValidateEditJSONSiblingEmptyArrayAndStreamingHeader(t *testing.T) {
	var raw bytes.Buffer
	if err := png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(raw.Bytes())

	if err := validateEditJSON(map[string]any{}, ""); err != nil {
		t.Fatalf("omitted optional reference: %v", err)
	}
	if err := validateEditJSON(map[string]any{"images": []any{}}, ""); err == nil || err.Error() != "请添加参考图" {
		t.Fatalf("empty reference array: %v", err)
	}
	for _, value := range []string{"/9j/AAAA", "//invalid.example/file", "/api/files/"} {
		if err := validateEditJSON(map[string]any{"image": value}, ""); err == nil {
			t.Fatalf("invalid reference accepted: %s", value)
		}
	}
	if err := validateEditJSON(map[string]any{"image_urls": []any{dataURL}, "images": []any{}}, ""); err != nil {
		t.Fatalf("sibling empty array rejected valid image: %v", err)
	}
	if err := validateEditJSON(map[string]any{"image": ""}, ""); err == nil || !strings.Contains(err.Error(), "为空") {
		t.Fatalf("explicit empty string should still report empty image, got %v", err)
	}
	if err := validateEditJSON(map[string]any{"images": []any{dataURL}}, "@图片2"); err == nil || !strings.Contains(err.Error(), "实际有 1 张") {
		t.Fatalf("out-of-range image mention should fail, got %v", err)
	}
	if err := validateEditJSON(map[string]any{"images": []any{"/api/files/ref-1/content"}}, ""); err != nil {
		t.Fatalf("relative internal URL rejected: %v", err)
	}
	if err := validateEditJSON(map[string]any{"image": "!!!not-base64"}, ""); err == nil || !strings.Contains(err.Error(), "图片头无效") {
		t.Fatalf("malformed base64 should report invalid header, got %v", err)
	}
	// 超大完整 base64 无需先整段解码即可读头（PNG 头有效，尾部零填充不影响 DecodeConfig）。
	largePayload := append(append([]byte{}, raw.Bytes()[:64]...), make([]byte, 3<<20)...)
	largeURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(largePayload)
	if err := validateEditJSON(map[string]any{"image": largeURL}, ""); err != nil {
		t.Fatalf("streaming header read failed on large payload: %v", err)
	}
}
