package service

import (
	"bytes"
	"image"
	"image/png"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestArchivedImageResult(t *testing.T) {
	inline := "data:image/png;base64,AA"
	task := model.CanvasImageTask{
		Status: "completed", ImageURL: "https://up/0.png", ImageURLs: []string{"https://up/0.png", "https://up/1.png", inline},
		Archives: []model.ImageArchive{
			{Position: 0, Status: "ready", ObjectID: "o0"},
			{Position: 1, Status: "pending"},
			{Position: 2, Status: "ready", ObjectID: "o2"},
		},
	}
	url, urls, sources, storageKey := archivedImageResult(task)
	// 归档就绪的位置换成服务端地址并带 storageKey；未就绪的保持上游链接；base64 不动。
	if url != "/api/files/o0/content" || storageKey != "server:o0" || urls[1] != "https://up/1.png" || urls[2] != inline {
		t.Fatalf("unexpected archived result: url=%s key=%s urls=%v", url, storageKey, urls)
	}
	if len(sources) != 3 || sources[0] != "https://up/0.png" {
		t.Fatalf("source urls should keep the upstream links: %v", sources)
	}
	if task.ImageURLs[0] != "https://up/0.png" || task.StorageKey != "" {
		t.Fatal("task itself must not be rewritten")
	}

	url, urls, sources, storageKey = archivedImageResult(model.CanvasImageTask{ImageURL: "https://up/0.png"})
	if url != "https://up/0.png" || len(urls) != 0 || len(sources) != 0 || storageKey != "" {
		t.Fatalf("task without archives should be returned as is: %s %v %v %q", url, urls, sources, storageKey)
	}
}

func TestValidateUploadContent(t *testing.T) {
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	pictureBytes := picture.Bytes()
	cases := []struct {
		name        string
		contentType string
		data        []byte
		invalid     bool
	}{
		{"空内容", "image/png", nil, true},
		{"完整 PNG", "image/png", pictureBytes, false},
		{"声明类型不含图片但内容是 PNG", "application/octet-stream", pictureBytes, false},
		{"网页内容声明成 PNG", "image/png", []byte("<html>upstream error</html>"), true},
		{"PNG 签名但读不出图片头", "image/png", pictureBytes[:16], true},
		{"SVG 原样放行", "image/svg+xml", []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), false},
	}
	for _, item := range cases {
		err := validateUploadContent(item.contentType, item.data)
		if item.invalid && err == nil {
			t.Fatalf("%s should be rejected", item.name)
		}
		if !item.invalid && err != nil {
			t.Fatalf("%s should be allowed: %v", item.name, err)
		}
	}
}
