package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

func TestIsImageEditModelUnregistered(t *testing.T) {
	grsaiBody := []byte(`{"error":{"message":"model not register: nano-banana-2"}}`)
	if !isImageEditModelUnregistered(http.StatusBadRequest, nil, grsaiBody) {
		t.Fatal("expected model not register to trigger fallback")
	}
	wrapped := []byte(`{"code":1,"data":null,"msg":"model not register: nano-banana-2"}`)
	if !isImageEditModelUnregistered(http.StatusBadRequest, nil, wrapped) {
		t.Fatal("expected wrapped msg model not register to trigger fallback")
	}
	if isImageEditModelUnregistered(http.StatusBadRequest, nil, []byte(`{"error":{"message":"content policy violation"}}`)) {
		t.Fatal("unrelated 400 must not trigger fallback")
	}
	if isImageEditModelUnregistered(http.StatusTooManyRequests, nil, grsaiBody) {
		t.Fatal("429 must not trigger fallback")
	}
	if isImageEditModelUnregistered(0, errors.New("dial timeout"), nil) {
		t.Fatal("transport error must not trigger fallback")
	}
}

func TestReadWrappedTaskErrorMessageField(t *testing.T) {
	// 部分中转的错误体字段是 message 而不是 msg，熔断要拿到原文才能识别渠道故障。
	if got := readWrappedTaskError([]byte(`{"code":1,"message":"insufficient credits"}`)); got != "insufficient credits" {
		t.Fatalf("got %q", got)
	}
	if got := readWrappedTaskError([]byte(`{"code":0,"message":"ok","data":[]}`)); got != "" {
		t.Fatalf("code 0 must not be an error, got %q", got)
	}
}

func TestImageGenerationFallbackFromEditMultipartBody(t *testing.T) {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	_ = writer.WriteField("model", "nano-banana-2")
	_ = writer.WriteField("prompt", "把橘猫换成奶牛猫")
	_ = writer.WriteField("size", "1024x1024")
	_ = writer.WriteField("quality", "auto")
	_ = writer.WriteField("n", "1")
	part, err := writer.CreateFormFile("image", "ref.png")
	if err != nil {
		t.Fatal(err)
	}
	pngBytes := append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, []byte("fake-png-payload")...)
	_, _ = part.Write(pngBytes)
	_ = writer.Close()

	raw, err := imageGenerationFallbackFromEditBody(buf.Bytes(), writer.FormDataContentType())
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	if out["model"] != "nano-banana-2" || out["prompt"] != "把橘猫换成奶牛猫" || out["n"] != float64(1) {
		t.Fatalf("unexpected fields: %v", out)
	}
	images, ok := out["image"].([]any)
	if !ok || len(images) != 1 {
		t.Fatalf("expected 1 reference image, got %v", out["image"])
	}
	url, _ := images[0].(string)
	b64, ok := strings.CutPrefix(url, "data:image/png;base64,")
	if !ok {
		t.Fatalf("expected png data url, got %s", url)
	}
	decoded, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || !bytes.Equal(decoded, pngBytes) {
		t.Fatal("decoded reference image does not match input")
	}
}

func TestImageGenerationFallbackFromEditJSONBody(t *testing.T) {
	in := []byte(`{"model":"nano-banana-2","prompt":"改图","size":"1:1","image":["data:image/png;base64,AAAA"],"output_format":"png"}`)
	raw, err := imageGenerationFallbackFromEditBody(in, "application/json")
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	if out["model"] != "nano-banana-2" || len(out["image"].([]any)) != 1 {
		t.Fatalf("unexpected json fallback: %v", out)
	}
	if _, ok := out["output_format"]; ok {
		t.Fatalf("fallback should only carry safe generation fields: %v", out)
	}
	if _, err := imageGenerationFallbackFromEditBody([]byte(`{"model":"m","prompt":"p"}`), "application/json"); err == nil {
		t.Fatal("missing reference image should error")
	}
}
