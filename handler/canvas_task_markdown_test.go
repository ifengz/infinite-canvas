package handler

import (
	"reflect"
	"testing"
)

func TestMarkdownImageURLs(t *testing.T) {
	text := "result:/n![layer1](https://cdn.example.com/a.png)/n![layer2](https://cdn.example.com/b.png)"
	want := []string{"https://cdn.example.com/a.png", "https://cdn.example.com/b.png"}
	if got := markdownImageURLs(text); !reflect.DeepEqual(got, want) {
		t.Fatalf("markdownImageURLs = %v, want %v", got, want)
	}
	if got := markdownImageURLs("no images here"); len(got) != 0 {
		t.Fatalf("markdownImageURLs = %v, want empty", got)
	}
}

func TestImageCandidateBytesBlocksPrivateAddress(t *testing.T) {
	if _, _, err := imageCandidateBytes("http://127.0.0.1:1/layer.png"); err == nil {
		t.Fatal("expected private address to be blocked")
	}
}
