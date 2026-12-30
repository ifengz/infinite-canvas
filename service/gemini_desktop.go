package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const DesktopLayers = "gemini-desktop-layers"

//go:embed gemini_desktop.ps1
var desktopScript []byte

var desktopSlot = make(chan struct{}, 1)
var desktopCapacity = make(chan struct{}, 4)

func CreateDesktopLayers(user model.AuthUser, projectID, nodeID, clientID string, data []byte) (model.CanvasImageTask, error) {
	var empty model.CanvasImageTask
	settings, err := PublicSettings()
	if err != nil || settings.ModelChannel.DefaultLayerModel != DesktopLayers || !UserCanUseRemoteModelChannel(user) {
		return empty, errors.New("管理员尚未启用 Gemini Desktop 或当前账号无权限")
	}
	if runtime.GOOS != "windows" {
		return empty, errors.New("Gemini Desktop 需要 Windows 交互桌面")
	}
	if _, found, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil || !found || nodeID == "" || !strings.HasPrefix(clientID, "client_image_task_") || len(clientID) > 128 {
		return empty, errors.New("请先保存画布，再提交拆层")
	}
	size, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png" && format != "webp") || int64(size.Width)*int64(size.Height) > 40000000 {
		return empty, errors.New("请选择不超过 4000 万像素的 PNG、JPEG 或 WebP 图片")
	}
	select {
	case desktopCapacity <- struct{}{}:
	default:
		return empty, errors.New("Gemini 桌面队列已满，请稍后重试")
	}
	task, created, err := CreateCanvasImageTask(CanvasImageTaskCreateInput{
		UserID: user.ID, UserDisplayName: user.DisplayName, Source: "canvas", SourceID: projectID, NodeID: nodeID, ClientTaskID: clientID,
		Model: DesktopLayers, ChannelID: DesktopLayers, ChannelName: "Gemini Desktop", GenerationType: "edit", Feature: "拆图层", Prompt: "按原图位置拆分为背景、中景和主体三个图层", RequestBody: fmt.Sprintf("sha256:%x", sha256.Sum256(data)),
	})
	if err != nil || !created {
		<-desktopCapacity
		return task, err
	}
	go func(task model.CanvasImageTask) {
		defer func() { <-desktopCapacity }()
		ctx, cleanup, err := CanvasTaskContext("image", user.ID, task.ID)
		if err == nil {
			defer cleanup()
			err = runDesktopLayers(ctx, &task, data, format, size)
		}
		if err != nil && !errors.Is(err, context.Canceled) {
			task.Status, task.CompletedAt, task.ProgressNote = "failed", now(), ""
			task.ImageURL, task.ImageURLs = "", nil
			task.Error = "Gemini 拆层失败：" + err.Error()
			if _, saveErr := SaveCanvasImageTask(task); saveErr != nil {
				log.Printf("desktop task %s: %v", task.ID, saveErr)
			}
		}
	}(task)
	return task, nil
}

func runDesktopLayers(parent context.Context, task *model.CanvasImageTask, data []byte, format string, size image.Config) error {
	task.Status = "processing"
	task.StartedAt = now()
	report := func(progress int, note string) error {
		task.Progress, task.ProgressNote = progress, note
		_, err := SaveCanvasImageTask(*task)
		return err
	}
	if err := report(1, "Gemini Desktop 排队中，最长等待 3 分钟"); err != nil {
		return err
	}
	select {
	case desktopSlot <- struct{}{}:
		defer func() { <-desktopSlot }()
	case <-parent.Done():
		return parent.Err()
	case <-time.After(3 * time.Minute):
		return errors.New("桌面繁忙，排队超时，请稍后重试")
	}
	dir, err := os.MkdirTemp("", "canvas-layers-")
	if err != nil {
		return errors.New("无法创建拆层工作目录")
	}
	defer os.RemoveAll(dir)
	// Windows PowerShell 5.1 uses the system code page for files without a BOM.
	script := append([]byte{0xef, 0xbb, 0xbf}, desktopScript...)
	if os.WriteFile(filepath.Join(dir, "bridge.ps1"), script, 0600) != nil || os.WriteFile(filepath.Join(dir, "input."+format), data, 0600) != nil {
		return errors.New("无法准备原图")
	}
	ctx, cancel := context.WithTimeout(parent, 16*time.Minute)
	defer cancel()
	shell, err := exec.LookPath("pwsh.exe")
	if err != nil {
		shell = filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	}
	cmd := exec.CommandContext(ctx, shell, "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-File", filepath.Join(dir, "bridge.ps1"), format)
	cmd.Dir = dir
	if err := cmd.Start(); err != nil {
		return errors.New("无法启动桥接，请检查 Windows PowerShell")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	last := time.Now()
	for {
		select {
		case err := <-done:
			if parent.Err() != nil {
				return parent.Err()
			}
			if ctx.Err() != nil {
				return errors.New("任务超过 16 分钟，已停止等待")
			}
			if err != nil {
				reason, _ := os.ReadFile(filepath.Join(dir, "failure"))
				if len(reason) > 0 {
					return errors.New(string(reason))
				}
				return errors.New("桥接已中断，请检查桌面和下载窗口后重试")
			}
			if err := report(95, "正在校验透明度和画幅"); err != nil {
				return err
			}
			return finishDesktopLayers(ctx, task, dir, size)
		case <-ticker.C:
			status := filepath.Join(dir, "status")
			if info, err := os.Stat(status); err == nil && info.ModTime().After(last) {
				var progress int
				body, err := os.ReadFile(status)
				parts := strings.SplitN(string(body), "|", 2)
				if err == nil && len(parts) == 2 {
					if _, err := fmt.Sscan(parts[0], &progress); err == nil && progress > 0 && progress < 95 && parts[1] != "" {
						last = info.ModTime()
						if parts[1] != task.ProgressNote {
							if err := report(progress, parts[1]); err != nil {
								cancel()
								<-done
								return err
							}
						}
					}
				}
			}
			if time.Since(last) > 35*time.Second {
				cancel()
				<-done
				return errors.New("桌面连续 35 秒无响应，请检查 Gemini 窗口后重试")
			}
		}
	}
}

func finishDesktopLayers(ctx context.Context, task *model.CanvasImageTask, dir string, source image.Config) error {
	seen := map[[32]byte]bool{}
	for i := 0; i < 3; i++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		data, err := os.ReadFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i)))
		hash := sha256.Sum256(data)
		if err != nil || len(data) > 32<<20 || seen[hash] {
			return errors.New("图层缺失、重复或超过 32 MB")
		}
		seen[hash] = true
		cfg, kind, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || int64(cfg.Width)*int64(cfg.Height) > 40000000 || (kind != "png" && kind != "jpeg") {
			return errors.New("图层格式或尺寸无效")
		}
		if i == 0 {
			if absRatio := float64(cfg.Width) * float64(source.Height) / (float64(cfg.Height) * float64(source.Width)); absRatio < 0.98 || absRatio > 1.02 {
				return errors.New("图层与原图比例不符")
			}
			task.Width, task.Height, task.MimeType, task.Bytes = cfg.Width, cfg.Height, "image/"+kind, int64(len(data))
		} else if cfg.Width != task.Width || cfg.Height != task.Height || kind != "png" {
			return errors.New("前景必须是同画幅透明 PNG")
		}
		img, _, err := image.Decode(bytes.NewReader(data))
		if err != nil {
			return errors.New("图层解码失败")
		}
		var clear, solid bool
		for y := 0; y < cfg.Height; y++ {
			for x := 0; x < cfg.Width; x++ {
				_, _, _, alpha := img.At(x, y).RGBA()
				clear = clear || alpha == 0
				solid = solid || alpha == 65535
				if i == 0 && alpha != 65535 {
					return errors.New("背景层缺少不透明底图")
				}
				if clear && solid {
					break
				}
			}
			if clear && solid {
				break
			}
		}
		if i > 0 && (!clear || !solid) {
			return errors.New("前景缺少实际透明像素或主体")
		}
		task.ImageURLs = append(task.ImageURLs, "data:image/"+kind+";base64,"+base64.StdEncoding.EncodeToString(data))
	}
	task.ImageURL = task.ImageURLs[0]
	task.Status, task.Progress, task.ProgressNote, task.CompletedAt = "completed", 100, "", now()
	return CompleteCanvasImageTask(ctx, *task)
}
