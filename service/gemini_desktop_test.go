package service

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func writeTestLayer(t *testing.T, dir string, index, w, h int, transparent bool) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 20, G: 40, B: 60, A: 255})
		}
	}
	if transparent {
		img.SetRGBA(0, 0, color.RGBA{A: 0})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", index)), buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestFinishDesktopLayersRejectsInvalidLayers(t *testing.T) {
	source := image.Config{Width: 40, Height: 40}
	t.Run("背景带透明像素", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, true)
		writeTestLayer(t, dir, 1, 40, 40, true)
		writeTestLayer(t, dir, 2, 40, 40, true)
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "不透明底图") {
			t.Fatalf("expected opaque background error, got %v", err)
		}
	})
	t.Run("重复图层", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, false)
		writeTestLayer(t, dir, 1, 40, 40, true)
		data, _ := os.ReadFile(filepath.Join(dir, "layer-1.bin"))
		_ = os.WriteFile(filepath.Join(dir, "layer-2.bin"), data, 0600)
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "重复") {
			t.Fatalf("expected duplicate layer error, got %v", err)
		}
	})
	t.Run("前景缺少不透明主体", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, false)
		writeTestLayer(t, dir, 1, 40, 40, true)
		img := image.NewRGBA(image.Rect(0, 0, 40, 40))
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "layer-2.bin"), buf.Bytes(), 0600); err != nil {
			t.Fatal(err)
		}
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "主体") {
			t.Fatalf("expected missing solid pixels error, got %v", err)
		}
	})
}
