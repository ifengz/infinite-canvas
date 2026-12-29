package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/url"
	"strings"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestImageEditMask(t *testing.T) {
	encode := func(img image.Image) []byte {
		var buffer bytes.Buffer
		if err := png.Encode(&buffer, img); err != nil {
			t.Fatal(err)
		}
		return buffer.Bytes()
	}
	base := image.NewNRGBA(image.Rect(0, 0, 4, 1))
	base.SetNRGBA(0, 0, color.NRGBA{10, 20, 30, 0})
	base.SetNRGBA(1, 0, color.NRGBA{37, 45, 90, 2})
	mask := image.NewAlpha(base.Bounds())
	generated := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	generated.SetNRGBA(0, 0, color.NRGBA{0, 255, 0, 255})
	for _, invalid := range [][]byte{encode(mask), encode(generated), []byte("truncated")} {
		if err := (&ImageEditMask{Original: encode(base), Mask: invalid}).Validate(); err == nil {
			t.Fatal("invalid mask accepted")
		}
	}
	mask.SetAlpha(2, 0, color.Alpha{128})
	mask.SetAlpha(3, 0, color.Alpha{255})
	edit := ImageEditMask{Original: encode(base), Mask: encode(mask)}
	if err := edit.Validate(); err != nil {
		t.Fatal(err)
	}
	url, size, err := edit.Composite("data:image/png;base64," + base64.StdEncoding.EncodeToString(encode(generated)))
	if err != nil {
		t.Fatal(err)
	}
	data, err := fetchImageSource(url, time.Second)
	if err != nil || int64(len(data)) != size {
		t.Fatal(size, err)
	}
	got, err := png.Decode(bytes.NewReader(data))
	if err != nil || got.Bounds() != base.Bounds() {
		t.Fatal("incorrect output size", err)
	}
	for x, want := range []color.NRGBA{base.NRGBAAt(0, 0), base.NRGBAAt(1, 0), {0, 255, 0, 128}, {0, 255, 0, 255}} {
		if pixel := got.At(x, 0); pixel != want {
			t.Errorf("x=%d: got %v want %v", x, pixel, want)
		}
	}
}

func TestImageEditMaskFeathersInsideSelection(t *testing.T) {
	mask := image.NewAlpha(image.Rect(0, 0, 24, 24))
	for y := 5; y < 19; y++ {
		for x := 5; x < 19; x++ {
			mask.SetAlpha(x, y, color.Alpha{255})
		}
	}
	mask.SetAlpha(15, 15, color.Alpha{64})
	got := featherMask(mask, mask.Bounds())
	for i, want := range []uint32{0, 153, 193, 224, 244, 255} {
		for _, p := range []image.Point{{4 + i, 10}, {10, 4 + i}} {
			_, _, _, a := got.At(p.X, p.Y).RGBA()
			if a>>8 != want {
				t.Errorf("%v: alpha %d, want %d", p, a>>8, want)
			}
		}
	}
	if _, _, _, a := got.At(15, 15).RGBA(); a>>8 != 64 {
		t.Errorf("partial mask alpha changed to %d", a>>8)
	}
}

func TestImageEditMaskCompositeFeathersIrregularSelection(t *testing.T) {
	encode := func(img image.Image) []byte {
		var buffer bytes.Buffer
		if err := png.Encode(&buffer, img); err != nil {
			t.Fatal(err)
		}
		return buffer.Bytes()
	}
	bounds := image.Rect(0, 0, 32, 32)
	original := image.NewNRGBA(bounds)
	generated := image.NewNRGBA(bounds)
	mask := image.NewAlpha(bounds)
	for y := 0; y < 32; y++ {
		for x := 0; x < 32; x++ {
			original.SetNRGBA(x, y, color.NRGBA{R: 255, A: 255})
			generated.SetNRGBA(x, y, color.NRGBA{B: 255, A: 255})
			if x >= 5 && x < 27 && y >= 5 && y < 27 && (x < 20 || y < 20) {
				mask.SetAlpha(x, y, color.Alpha{A: 255})
			}
		}
	}
	result, _, err := (&ImageEditMask{Original: encode(original), Mask: encode(mask)}).Composite("data:image/png;base64," + base64.StdEncoding.EncodeToString(encode(generated)))
	if err != nil {
		t.Fatal(err)
	}
	data, err := fetchImageSource(result, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	output, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		point     image.Point
		red, blue uint32
	}{
		{image.Pt(4, 12), 255, 0},
		{image.Pt(5, 12), 102, 153},
		{image.Pt(10, 12), 0, 255},
		{image.Pt(24, 24), 255, 0},
	} {
		r, _, b, a := output.At(tc.point.X, tc.point.Y).RGBA()
		if r>>8 != tc.red || b>>8 != tc.blue || a>>8 != 255 {
			t.Errorf("%v: got (%d,%d,%d), want (%d,%d,255)", tc.point, r>>8, b>>8, a>>8, tc.red, tc.blue)
		}
	}
}

func TestImageChannelFailure(t *testing.T) {
	// 状态码和文案取自线上图片记录：Grsai 的负载、余额类故障多数是 HTTP 200 包着错误体，少数是 HTTP 400。
	for _, test := range []struct {
		status  int
		message string
		want    bool
	}{
		{503, "", true},
		{429, "", true},
		{408, "", true},
		{400, "excessive system load", true},
		{200, "insufficient credits", true},
		{200, "excessive system load", true},
		{200, "content policy violation", false},
		// 线上同一条提示词连续三次 generate failed，同时段同渠道别的提示词成功，属于输入问题。
		{200, "generate failed", false},
		{200, "图片接口没有返回图片", false},
		{400, "model not register: nano-banana-2", false},
		{400, "reference image upload failed, please check the reference image", false},
		{413, "生图渠道拒绝过大的请求", false},
		{404, "Not Found", false},
	} {
		if got := IsImageChannelFailure(test.status, test.message); got != test.want {
			t.Errorf("status=%d message=%q: got %v", test.status, test.message, got)
		}
	}
}

func TestShouldSwitchImageChannel(t *testing.T) {
	for _, test := range []struct {
		status          int
		message         string
		transportFailed bool
		want            bool
	}{
		{429, "rate limit", false, true},
		{503, "", false, true},
		{408, "timeout", false, true},
		{400, "excessive system load", false, true},
		{200, "insufficient credits", false, true},
		{413, "request too large", false, false},
		{400, "generate failed", false, false},
		{502, "生图渠道请求失败：请求超时", true, false},
		{200, "partial body", true, false},
	} {
		if got := ShouldSwitchImageChannel(test.status, test.message, test.transportFailed); got != test.want {
			t.Errorf("status=%d message=%q transportFailed=%v: got %v, want %v", test.status, test.message, test.transportFailed, got, test.want)
		}
	}
}

func TestImageChannelRecovery(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		reserve := func() *ImageChannelAttempt { return reserveImageChannel("primary", "image-test") }
		reserve().Finish(false, true)
		time.Sleep(9 * time.Minute)
		reserve().Finish(false, true)
		time.Sleep(2 * time.Minute)
		reserve().Finish(false, true)
		reserve().Finish(false, false)
		late := reserve()
		if late == nil {
			t.Fatal("stale or neutral failures opened circuit")
		}
		time.Sleep(time.Minute)
		reserve().Finish(false, true)
		late.Finish(true, false)
		if reserve() != nil {
			t.Fatal("failures at minutes 9, 11 and 12 must open the circuit")
		}
		if reserveImageChannel("primary", "other") == nil || reserveImageChannel("secondary", "image-test") == nil {
			t.Fatal("unrelated channel or model blocked")
		}
		for _, delay := range []time.Duration{15 * time.Minute, time.Hour, 6 * time.Hour, 24 * time.Hour} {
			time.Sleep(delay - time.Second)
			if reserve() != nil {
				t.Fatal("cooldown ended early", delay)
			}
			time.Sleep(time.Second)
			probe := reserve()
			if probe == nil || reserve() != nil {
				t.Fatal("expected one probe", delay)
			}
			probe.Finish(false, false)
			probe = reserve()
			if probe == nil {
				t.Fatal("cancelled probe blocked recovery")
			}
			probe.Finish(delay == 24*time.Hour, delay < 24*time.Hour)
		}
		if reserve() == nil || reserve() == nil {
			t.Fatal("success did not reopen channel")
		}
	})
}

func TestImageNetworkError(t *testing.T) {
	for _, test := range []struct {
		err  error
		want string
	}{
		{errors.New("net/http: TLS handshake timeout"), "TLS 握手超时"},
		{context.DeadlineExceeded, "请求超时"},
		{context.Canceled, "请求已取消"},
		{syscall.ECONNRESET, "连接被重置"},
		{io.EOF, "连接提前关闭（EOF）"},
		{io.ErrUnexpectedEOF, "传输意外中断（unexpected EOF）"},
	} {
		wrapped := &url.Error{Op: "Get", URL: "https://example.invalid/private", Err: test.err}
		if got := ImageNetworkError(wrapped); got != test.want {
			t.Errorf("got %q, want %q", got, test.want)
		}
	}
	if _, err := readImageBytes(strings.NewReader("")); err == nil || err.Error() != "图片内容为空" {
		t.Fatal("empty source", err)
	}
}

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
		err := validateUploadContent("", item.contentType, item.data)
		if item.invalid && err == nil {
			t.Fatalf("%s should be rejected", item.name)
		}
		if !item.invalid && err != nil {
			t.Fatalf("%s should be allowed: %v", item.name, err)
		}
	}
}
