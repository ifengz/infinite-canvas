package handler

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"mime"
	"mime/multipart"
	"testing"
)

func TestStripCanvasTaskMultipartFieldsNormalizesImages(t *testing.T) {
	tests := []struct {
		name            string
		filename        string
		data            []byte
		normalizeImages bool
		wantFilename    string
		wantContentType string
	}{
		{name: "jpeg", filename: "reference.png", data: []byte{0xff, 0xd8, 0xff, 0xdb, 0x00}, normalizeImages: true, wantFilename: "reference.jpg", wantContentType: "image/jpeg"},
		{name: "png", filename: "reference.jpg", data: []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}, normalizeImages: true, wantFilename: "reference.png", wantContentType: "image/png"},
		{name: "webp", filename: "reference.jpeg", data: []byte("RIFF\x04\x00\x00\x00WEBPVP8 "), normalizeImages: true, wantFilename: "reference.webp", wantContentType: "image/webp"},
		{name: "unknown", filename: "reference.bin", data: []byte("unknown"), normalizeImages: true, wantFilename: "reference.bin", wantContentType: "application/octet-stream"},
		{name: "disabled", filename: "reference.bin", data: []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}, wantFilename: "reference.bin", wantContentType: "application/octet-stream"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			raw, contentType := canvasTaskMultipartBody(t, test.filename, test.data)
			var info *imageRequestInfo
			if test.normalizeImages {
				info = &imageRequestInfo{}
			}
			body, cleanedContentType, meta, err := stripCanvasTaskMultipartFields(bytes.NewReader(raw), contentType, info)
			if err != nil {
				t.Fatal(err)
			}
			if info != nil && (info.model != "test-model" || info.count != 2 || info.size != "1024x1024" || info.quality != "high" || info.summary != summarizeMultipartAIRequest(body, cleanedContentType)) {
				t.Fatalf("parsed metadata does not match outgoing request: %+v", info)
			}
			if meta["_canvas_prompt"] != "prompt" {
				t.Fatalf("meta prompt = %q", meta["_canvas_prompt"])
			}
			_, params, err := mime.ParseMediaType(cleanedContentType)
			if err != nil {
				t.Fatal(err)
			}
			form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(1 << 20)
			if err != nil {
				t.Fatal(err)
			}
			defer form.RemoveAll()
			if len(form.Value["model"]) != 1 || form.Value["model"][0] != "test-model" {
				t.Fatalf("model = %#v", form.Value["model"])
			}
			files := form.File["image"]
			if len(files) != 1 {
				t.Fatalf("files = %d", len(files))
			}
			if files[0].Filename != test.wantFilename {
				t.Fatalf("filename = %q, want %q", files[0].Filename, test.wantFilename)
			}
			if got := files[0].Header.Get("Content-Type"); got != test.wantContentType {
				t.Fatalf("content type = %q, want %q", got, test.wantContentType)
			}
			file, err := files[0].Open()
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(file)
			_ = file.Close()
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, test.data) {
				t.Fatalf("data = %v, want %v", got, test.data)
			}
		})
	}
}

func canvasTaskMultipartBody(t *testing.T, filename string, data []byte) ([]byte, string) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("_canvas_prompt", "prompt"); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteField("model", "test-model"); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]string{"n": "2", "resolution": "1024x1024", "quality": "high"} {
		if err := writer.WriteField(key, value); err != nil {
			t.Fatal(err)
		}
	}
	part, err := writer.CreateFormFile("image", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return body.Bytes(), writer.FormDataContentType()
}

func TestLocalEditStorageKeysStayOutOfUpstreamAndEnterSummary(t *testing.T) {
	var origBuf, maskBuf bytes.Buffer
	_ = png.Encode(&origBuf, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	_ = png.Encode(&maskBuf, image.NewRGBA(image.Rect(0, 0, 2, 2)))

	var rawBody bytes.Buffer
	writer := multipart.NewWriter(&rawBody)
	for key, value := range map[string]string{
		"model":                     "test-model",
		"prompt":                    "edit",
		"_canvas_edit_original_key": "server:orig-1",
		"_canvas_edit_mask_key":     "server:mask-2",
	} {
		_ = writer.WriteField(key, value)
	}
	for field, data := range map[string][]byte{"_canvas_original": origBuf.Bytes(), "_canvas_mask": maskBuf.Bytes(), "image": []byte("marked")} {
		part, err := writer.CreateFormFile(field, field+".png")
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write(data)
	}
	_ = writer.Close()

	info := &imageRequestInfo{}
	body, contentType, _, err := stripCanvasTaskMultipartFields(bytes.NewReader(rawBody.Bytes()), writer.FormDataContentType(), info)
	if err != nil {
		t.Fatal(err)
	}
	if info.edit == nil || info.editOriginalKey != "server:orig-1" || info.editMaskKey != "server:mask-2" || !bytes.Equal(info.edit.Original, origBuf.Bytes()) {
		t.Fatalf("local edit payload lost keys or bytes: %+v", info)
	}
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		t.Fatal(err)
	}
	form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(1 << 20)
	if err != nil {
		t.Fatal(err)
	}
	defer form.RemoveAll()
	for _, key := range []string{"_canvas_original", "_canvas_mask"} {
		if len(form.File[key]) != 0 {
			t.Fatalf("upstream still has file %s", key)
		}
	}
	for _, key := range []string{"_canvas_edit_original_key", "_canvas_edit_mask_key"} {
		if len(form.Value[key]) != 0 {
			t.Fatalf("upstream still has field %s", key)
		}
	}

	summary := summarizeLocalEditStorageKeys(info.summary, info.editOriginalKey, info.editMaskKey)
	parsed := map[string]any{}
	if err := json.Unmarshal([]byte(summary), &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed["localEditOriginalUrl"] != "/api/files/orig-1/content" || parsed["localEditMaskUrl"] != "/api/files/mask-2/content" {
		t.Fatalf("summary urls wrong: %v", parsed)
	}
	if _, ok := parsed["files"]; !ok {
		t.Fatalf("summary lost original fields: %v", parsed)
	}
	if got := summarizeLocalEditStorageKeys(info.summary, "image:local", "server:webdav:abc"); got != info.summary {
		t.Fatalf("non-server-file key should not add urls: %s", got)
	}
	if got := summarizeLocalEditStorageKeys(info.summary, "server:../evil", "server:bad key"); got != info.summary {
		t.Fatalf("malformed server key should not add urls: %s", got)
	}
	forged := `{"files":[],"localEditOriginalUrl":"/api/files/fake/content","localEditMaskUrl":"/api/files/fake-mask/content"}`
	cleaned := summarizeLocalEditStorageKeys(forged, "image:local", "server:webdav:abc")
	parsedCleaned := map[string]any{}
	if err := json.Unmarshal([]byte(cleaned), &parsedCleaned); err != nil {
		t.Fatal(err)
	}
	if _, ok := parsedCleaned["localEditOriginalUrl"]; ok {
		t.Fatalf("client-supplied original url was not removed: %s", cleaned)
	}
	if _, ok := parsedCleaned["localEditMaskUrl"]; ok {
		t.Fatalf("client-supplied mask url was not removed: %s", cleaned)
	}
}
