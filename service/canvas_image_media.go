package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	adminImageThumbSide = 160
	adminImageMaxBytes  = 32 << 20
	adminImageMaxPixels = 24_000_000
	adminImageCacheSize = 300
)

var adminImageThumbCache = struct {
	sync.Mutex
	items map[string][]byte
	order []string
}{items: map[string][]byte{}}

// 原图可能有几千万像素，同时解码多张很吃内存，缩略图生成限制并发。
var adminImageThumbSlots = make(chan struct{}, 2)

// AdminCanvasImageThumb 返回后台列表用的缩略图，缩放失败（如 webp）时回原图。
func AdminCanvasImageThumb(id string) ([]byte, string, error) {
	id = strings.TrimSpace(id)
	if data, ok := adminImageThumbCached(id); ok {
		return data, "image/jpeg", nil
	}
	adminImageThumbSlots <- struct{}{}
	defer func() { <-adminImageThumbSlots }()
	if data, ok := adminImageThumbCached(id); ok {
		return data, "image/jpeg", nil
	}
	data, contentType, err := AdminCanvasImageFile(id)
	if err != nil {
		return nil, "", err
	}
	thumb := scaleAdminImage(data, adminImageThumbSide)
	if len(thumb) == 0 {
		return data, contentType, nil
	}
	adminImageThumbCachePut(id, thumb)
	return thumb, "image/jpeg", nil
}

// AdminCanvasImageFile 读取生成记录的原图字节，兼容 data url、本地存储和上游链接。
func AdminCanvasImageFile(id string) ([]byte, string, error) {
	task, found, err := repository.GetAdminCanvasImageTaskImage(strings.TrimSpace(id))
	if err != nil {
		return nil, "", err
	}
	if !found {
		return nil, "", errors.New("生成记录不存在")
	}
	imageURL := strings.TrimSpace(task.ImageURL)
	if objectID, ok := strings.CutPrefix(strings.TrimSpace(task.StorageKey), "server:"); ok && objectID != "" {
		download, err := DownloadStorageObject(objectID, "")
		if err != nil {
			return nil, "", err
		}
		defer download.Stream.Close()
		data, err := io.ReadAll(io.LimitReader(download.Stream, adminImageMaxBytes))
		return data, firstNonEmpty(download.Object.MimeType, task.MimeType, http.DetectContentType(data)), err
	}
	if strings.HasPrefix(imageURL, "data:") {
		header, payload, ok := strings.Cut(imageURL, ",")
		if !ok {
			return nil, "", errors.New("图片数据无效")
		}
		data, err := base64.StdEncoding.DecodeString(payload)
		if err != nil {
			return nil, "", errors.New("图片数据无效")
		}
		return data, firstNonEmpty(strings.TrimPrefix(strings.Split(header, ";")[0], "data:"), task.MimeType), nil
	}
	if strings.HasPrefix(imageURL, "http://") || strings.HasPrefix(imageURL, "https://") {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, imageURL, nil)
		if err != nil {
			return nil, "", err
		}
		response, err := SafeProxyHTTPClient().Do(request)
		if err != nil {
			return nil, "", err
		}
		defer response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return nil, "", errors.New("读取图片失败：" + response.Status)
		}
		data, err := io.ReadAll(io.LimitReader(response.Body, adminImageMaxBytes))
		return data, firstNonEmpty(strings.Split(response.Header.Get("Content-Type"), ";")[0], task.MimeType), err
	}
	return nil, "", errors.New("图片地址无效")
}

// scaleAdminImage 按最长边等比缩放成 JPEG；格式不支持或没有变小时返回 nil。
func scaleAdminImage(data []byte, side int) []byte {
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	// 超大图解码要几百 MB，直接回原图交给浏览器缩放。
	if config.Width*config.Height > adminImageMaxPixels {
		return nil
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	bounds := src.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width < 1 || height < 1 {
		return nil
	}
	ratio := min(float64(side)/float64(max(width, height)), 1)
	dstWidth, dstHeight := max(int(float64(width)*ratio), 1), max(int(float64(height)*ratio), 1)
	dst := image.NewRGBA(image.Rect(0, 0, dstWidth, dstHeight))
	for y := 0; y < dstHeight; y++ {
		y0 := bounds.Min.Y + y*height/dstHeight
		y1 := max(bounds.Min.Y+(y+1)*height/dstHeight, y0+1)
		for x := 0; x < dstWidth; x++ {
			x0 := bounds.Min.X + x*width/dstWidth
			x1 := max(bounds.Min.X+(x+1)*width/dstWidth, x0+1)
			var r, g, b uint64
			count := 0
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					sr, sg, sb, _ := src.At(sx, sy).RGBA()
					r, g, b, count = r+uint64(sr), g+uint64(sg), b+uint64(sb), count+1
				}
			}
			dst.Set(x, y, color.RGBA{R: uint8(r / uint64(count) >> 8), G: uint8(g / uint64(count) >> 8), B: uint8(b / uint64(count) >> 8), A: 255})
		}
	}
	var buffer bytes.Buffer
	if err := jpeg.Encode(&buffer, dst, &jpeg.Options{Quality: 78}); err != nil {
		return nil
	}
	if buffer.Len() >= len(data) {
		return nil
	}
	return buffer.Bytes()
}

func adminImageThumbCached(id string) ([]byte, bool) {
	adminImageThumbCache.Lock()
	defer adminImageThumbCache.Unlock()
	data, ok := adminImageThumbCache.items[id]
	return data, ok
}

func adminImageThumbCachePut(id string, data []byte) {
	adminImageThumbCache.Lock()
	defer adminImageThumbCache.Unlock()
	if len(adminImageThumbCache.order) >= adminImageCacheSize {
		delete(adminImageThumbCache.items, adminImageThumbCache.order[0])
		adminImageThumbCache.order = adminImageThumbCache.order[1:]
	}
	adminImageThumbCache.items[id] = data
	adminImageThumbCache.order = append(adminImageThumbCache.order, id)
}
