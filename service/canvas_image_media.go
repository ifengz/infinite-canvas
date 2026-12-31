package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
	"golang.org/x/sync/singleflight"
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

var adminImageReads singleflight.Group

// AdminCanvasImageThumb 返回后台列表用的缩略图，缩放失败（如 webp）时回原图。
func AdminCanvasImageThumb(id string, position int) ([]byte, string, error) {
	id = strings.TrimSpace(id)
	key := strconv.Itoa(position) + ":" + id
	if data, ok := adminImageThumbCached(key); ok {
		return data, "image/jpeg", nil
	}
	adminImageThumbSlots <- struct{}{}
	defer func() { <-adminImageThumbSlots }()
	if data, ok := adminImageThumbCached(key); ok {
		return data, "image/jpeg", nil
	}
	data, contentType, err := AdminCanvasImageFile(id, position)
	if err != nil {
		return nil, "", err
	}
	thumb := scaleAdminImage(data, adminImageThumbSide)
	if len(thumb) == 0 {
		return data, contentType, nil
	}
	adminImageThumbCachePut(key, thumb)
	return thumb, "image/jpeg", nil
}

// AdminCanvasImageFile 读取生成记录的原图字节，兼容 data url、本地存储和上游链接。
func AdminCanvasImageFile(id string, position int) ([]byte, string, error) {
	type media struct {
		data []byte
		mime string
	}
	id = strings.TrimSpace(id)
	result, err, _ := adminImageReads.Do(strconv.Itoa(position)+":"+id, func() (any, error) {
		data, mime, err := readAdminImage(id, position)
		return media{data, mime}, err
	})
	if err != nil {
		return nil, "", err
	}
	file := result.(media)
	return file.data, file.mime, nil
}

var ErrPrivateDesktopImage = errors.New("请从登录后的拆层任务查看图片")

func readAdminImage(id string, position int) ([]byte, string, error) {
	private, err := repository.IsDesktopTask(id)
	if err != nil {
		return nil, "", err
	}
	if private {
		return nil, "", ErrPrivateDesktopImage
	}
	jobs, err := repository.ImageArchives([]string{id})
	if err != nil {
		return nil, "", err
	}
	if position < 0 || position >= max(1, len(jobs)) {
		return nil, "", errors.New("图片序号无效")
	}
	if len(jobs) > 0 {
		job := jobs[position]
		if job.Position != position {
			return nil, "", errors.New("图片序号无效")
		}
		if job.Status == "ready" {
			download, err := DownloadStorageObject(job.ObjectID, "")
			if err != nil {
				return nil, "", err
			}
			defer download.Stream.Close()
			data, err := readImageBytes(download.Stream)
			if err != nil || sha256Hex(data) != download.Object.SHA256 {
				return nil, "", errors.New("归档内容校验失败")
			}
			return data, http.DetectContentType(data), nil
		}
		data, err := archiveSource(job, 10*time.Second)
		return data, http.DetectContentType(data), err
	}
	task, found, err := repository.GetAdminCanvasImageTaskImage(id)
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
		data, err := readImageBytes(download.Stream)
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
		if task.Status == "completed" && task.UserID != "" && task.StorageKey == "" {
			data, mime, err := savedImageResult(task, 0)
			if err != nil {
				log.Printf("saved image result unavailable: task=%q error=%T", task.ID, err)
			} else if len(data) > 0 {
				return data, mime, nil
			}
		}
		data, err := fetchImageSource(imageURL, 10*time.Second)
		if err != nil {
			return nil, "", err
		}
		mime := http.DetectContentType(data)
		inline := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
		if len(task.ImageURLs) > 0 && task.ImageURLs[0] == task.ImageURL {
			task.ImageURLs[0] = inline
		}
		task.ImageURL, task.MimeType, task.Bytes = inline, mime, int64(len(data))
		if err := repository.ArchiveCanvasImageTask(task, imageURL); err != nil {
			log.Printf("image archive write failed: task=%q error=%T", task.ID, err)
			return nil, "", errors.New("图片补存失败")
		}
		return data, task.MimeType, nil
	}
	return nil, "", errors.New("图片地址无效")
}

func savedImageResult(task model.CanvasImageTask, position int) ([]byte, string, error) {
	key, err := imageResultKey(task, position)
	id, server := strings.CutPrefix(key, "server:")
	if err != nil || !server || id == "" {
		return nil, "", err
	}
	object, err := repository.GetStorageObject(id)
	if err != nil || object.CreatedBy != task.UserID || object.DeletedAt != "" {
		return nil, "", err
	}
	download, err := DownloadStorageObject(id, "")
	if err != nil {
		return nil, "", err
	}
	defer download.Stream.Close()
	data, err := readImageBytes(download.Stream)
	if err != nil {
		return nil, "", err
	}
	mime := http.DetectContentType(data)
	if !strings.HasPrefix(mime, "image/") || (object.Bytes > 0 && int64(len(data)) != object.Bytes) {
		return nil, "", errors.New("生成结果文件无效")
	}
	return data, mime, nil
}

func imageResultKey(task model.CanvasImageTask, position int) (string, error) {
	switch task.Source {
	case "canvas":
		if position != 0 || task.SourceID == "" || task.NodeID == "" {
			return "", nil
		}
		project, found, err := repository.GetUserCanvasProject(task.UserID, task.SourceID)
		if err != nil || !found {
			return "", err
		}
		var canvas struct {
			Nodes []struct {
				ID       string
				Metadata struct{ ImageTaskResultID, StorageKey string }
			}
		}
		if err := json.Unmarshal([]byte(project.ProjectData), &canvas); err != nil {
			return "", err
		}
		for _, node := range canvas.Nodes {
			if node.ID == task.NodeID && node.Metadata.ImageTaskResultID == task.ID {
				return node.Metadata.StorageKey, nil
			}
		}
	case "image-workbench":
		payloads, err := repository.ImageResultPayloads(task.UserID, task.ID)
		if err != nil {
			return "", err
		}
		for _, payload := range payloads {
			var result struct{ Images []struct{ StorageKey string } }
			if err := json.Unmarshal([]byte(payload), &result); err != nil {
				return "", err
			}
			if position < len(result.Images) && strings.HasPrefix(result.Images[position].StorageKey, "server:") {
				return result.Images[position].StorageKey, nil
			}
		}
	}
	return "", nil
}

// ImageNetworkError 只返回固定的错误分类，避免把带签名的源地址放进任务记录。
func ImageNetworkError(err error) string {
	var networkError net.Error
	switch {
	case errors.Is(err, context.Canceled):
		return "请求已取消"
	case strings.Contains(err.Error(), "TLS handshake timeout"):
		return "TLS 握手超时"
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &networkError) && networkError.Timeout():
		return "请求超时"
	case errors.Is(err, io.ErrUnexpectedEOF):
		return "传输意外中断（unexpected EOF）"
	case errors.Is(err, io.EOF):
		return "连接提前关闭（EOF）"
	case errors.Is(err, syscall.ECONNRESET):
		return "连接被重置"
	case strings.Contains(err.Error(), "无法解析目标地址"):
		return "无法解析目标地址"
	case strings.Contains(err.Error(), "禁止访问本地或内网地址"):
		return "目标地址受限"
	default:
		return "网络连接失败"
	}
}

func readImageBytes(reader io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, adminImageMaxBytes+1))
	if err != nil {
		return nil, errors.New("图片读取失败：" + ImageNetworkError(err))
	}
	if len(data) == 0 {
		return nil, errors.New("图片内容为空")
	}
	if len(data) > adminImageMaxBytes {
		return nil, errors.New("图片超过 32 MiB")
	}
	return data, nil
}

func fetchImageSource(source string, timeout time.Duration) ([]byte, error) {
	data, err := readImageSource(source, timeout)
	if err != nil {
		return nil, err
	}
	_, err = decodeImage(data)
	if err != nil {
		return nil, err
	}
	return data, nil
}

func readImageSource(source string, timeout time.Duration) ([]byte, error) {
	if strings.HasPrefix(source, "data:image/") {
		_, payload, ok := strings.Cut(source, ";base64,")
		if !ok {
			return nil, errors.New("图片数据无效")
		}
		return readImageBytes(base64.NewDecoder(base64.StdEncoding, strings.NewReader(payload)))
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
	if err != nil || (request.URL.Scheme != "http" && request.URL.Scheme != "https") {
		return nil, errors.New("图片地址无效")
	}
	response, err := SafeProxyHTTPClient().Do(request)
	if err != nil {
		return nil, errors.New("无法连接图片源：" + ImageNetworkError(err))
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New("读取图片失败：" + http.StatusText(response.StatusCode))
	}
	return readImageBytes(response.Body)
}

// ImageEditMask 只用于本次合成，原图和选区均不发给渠道。
type ImageEditMask struct {
	Original []byte `json:"original"`
	Mask     []byte `json:"mask"`
}

// 限制大图并发解码。等待渠道期间只持有压缩后的 PNG。
var editImageSlot = make(chan struct{}, 1)

func (edit *ImageEditMask) Validate() error {
	editImageSlot <- struct{}{}
	defer func() { <-editImageSlot }()
	var bounds image.Rectangle
	for index, data := range [][]byte{edit.Original, edit.Mask} {
		cfg, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil || len(data) > adminImageMaxBytes || cfg.Height <= 0 || cfg.Width > adminImageMaxPixels/cfg.Height {
			return errors.New("局部编辑需要有效的 PNG，单张上限 32 MiB、2400 万像素")
		}
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			return errors.New("局部编辑图片不完整")
		}
		if index == 0 {
			bounds = img.Bounds()
			continue
		}
		if img.Bounds() != bounds {
			return errors.New("局部编辑选区与原图尺寸不一致")
		}
		for y := range cfg.Height {
			for x := range cfg.Width {
				if _, _, _, a := img.At(x, y).RGBA(); a != 0 {
					return nil
				}
			}
		}
	}
	return errors.New("局部编辑选区为空")
}

func (edit *ImageEditMask) Composite(source string) (string, int64, error) {
	data, err := readImageSource(source, 45*time.Second)
	if err != nil {
		return "", 0, err
	}
	editImageSlot <- struct{}{}
	defer func() { <-editImageSlot }()
	original, err := png.Decode(bytes.NewReader(edit.Original))
	if err != nil {
		return "", 0, err
	}
	mask, err := png.Decode(bytes.NewReader(edit.Mask))
	if err != nil {
		return "", 0, err
	}
	generated, err := decodeImage(data)
	if err != nil {
		return "", 0, err
	}
	bounds := original.Bounds()
	out := image.NewNRGBA(bounds)
	draw.Draw(out, bounds, original, image.Point{}, draw.Src)
	if generated.Bounds() != bounds {
		scaled := image.NewRGBA(bounds)
		draw.ApproxBiLinear.Scale(scaled, bounds, generated, generated.Bounds(), draw.Src, nil)
		generated = scaled
	}
	// DrawMask 会跳过透明选区。直接带 DstMask 缩放会重写选区外的半透明像素。
	// 蒙版边缘固定羽化几像素，避免模型重绘结果在原图接缝处出现硬边。
	draw.DrawMask(out, bounds, generated, image.Point{}, featherMask(mask, bounds), image.Point{}, draw.Over)
	var result bytes.Buffer
	if err := png.Encode(&result, out); err != nil {
		return "", 0, err
	}
	if result.Len() > adminImageMaxBytes {
		return "", 0, errors.New("局部编辑结果超过 32 MiB")
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(result.Bytes()), int64(result.Len()), nil
}

// 两次半径 2 的盒式模糊只向选区内羽化 4px，保留原有透明区和更淡的笔触。
func featherMask(mask image.Image, bounds image.Rectangle) image.Image {
	const radius = 2
	width, height := bounds.Dx(), bounds.Dy()
	if min(width, height) < 2*radius+1 {
		return mask
	}
	alpha := image.NewAlpha(bounds)
	draw.Draw(alpha, bounds, mask, bounds.Min, draw.Src)
	original := bytes.Clone(alpha.Pix)
	boxBlurAlpha(alpha, radius)
	boxBlurAlpha(alpha, radius)
	for i, a := range original {
		alpha.Pix[i] = min(a, alpha.Pix[i])
	}
	return alpha
}

// 每行或列先求前缀和，再原地写入均值。
func boxBlurAlpha(img *image.Alpha, radius int) {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	prefix := make([]int, max(width, height)+1)
	blurLine := func(start, length, stride int) {
		for i := range length {
			prefix[i+1] = prefix[i] + int(img.Pix[start+i*stride])
		}
		for i := range length {
			left, right := max(0, i-radius), min(length, i+radius+1)
			img.Pix[start+i*stride] = uint8((prefix[right] - prefix[left]) / (right - left))
		}
	}
	for y := range height {
		blurLine(y*img.Stride, width, 1)
	}
	for x := range width {
		blurLine(x, height, img.Stride)
	}
}

func validatedImage(reader io.Reader) ([]byte, error) {
	data, err := readImageBytes(reader)
	if err != nil {
		return nil, err
	}
	if _, err := decodeImage(data); err != nil {
		return nil, err
	}
	return data, nil
}

func decodeImage(data []byte) (image.Image, error) {
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > adminImageMaxPixels/config.Height {
		return nil, errors.New("图片格式无效或超过解码上限")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, errors.New("图片内容不完整")
	}
	return img, nil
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
