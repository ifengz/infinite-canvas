package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const DesktopLayers = model.DesktopLayers

// The canvas server owns the FIFO. An interrupted request is never submitted again.
var desktopQueue struct {
	sync.Mutex
	ids    []string
	active string
}

func desktopInput(id string) string {
	return filepath.Join("data", "gemini", "inputs", fmt.Sprintf("%x", sha256.Sum256([]byte(id))))
}

func CreateDesktopLayers(user model.AuthUser, projectID, nodeID, clientID string, data []byte) (model.CanvasImageTask, error) {
	return enqueueDesktop(user, projectID, nodeID, clientID, data, nil)
}

func enqueueDesktop(user model.AuthUser, projectID, nodeID, clientID string, data []byte, retry *model.CanvasImageTask) (model.CanvasImageTask, error) {
	var empty model.CanvasImageTask
	settings, err := repository.GetSettings()
	if err != nil || !settings.Public.ModelChannel.DesktopEnabled || !UserCanUseRemoteModelChannel(user) {
		return empty, errors.New("管理员尚未启用 Gemini Desktop 或当前账号无权限")
	}
	if _, found, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil || !found || nodeID == "" || !strings.HasPrefix(clientID, "client_image_task_") || len(clientID) > 128 {
		return empty, errors.New("请先保存画布，再提交拆层")
	}
	size, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png" && format != "webp") || int64(size.Width)*int64(size.Height) > 40000000 {
		return empty, errors.New("请选择不超过 4000 万像素的 PNG、JPEG 或 WebP 图片")
	}
	desktopQueue.Lock()
	defer desktopQueue.Unlock()
	if len(desktopQueue.ids) >= 4 || slices.Contains(desktopQueue.ids, clientID) {
		if retry == nil {
			if prior, found, err := repository.GetUserCanvasImageTask(user.ID, clientID); err == nil && found && prior.Model == DesktopLayers && prior.SourceID == projectID && prior.NodeID == nodeID && prior.RequestBody == fmt.Sprintf("sha256:%x", sha256.Sum256(data)) {
				return prior, nil
			}
		}
		return empty, errors.New("Gemini 队列已满或任务已提交")
	}
	var task model.CanvasImageTask
	if retry != nil {
		task = *retry
		task.Status, task.Error, task.ProgressNote, task.Progress = "queued", "", "", 0
		task.StartedAt, task.CompletedAt = "", ""
		task.CreatedAt = now()
		task.UpdatedAt = task.CreatedAt
		task.ResponseBody += task.CreatedAt + " 手动重试\n"
		if err := repository.RetryDesktopTask(task); err != nil {
			return empty, err
		}
	} else {
		var created bool
		task, created, err = CreateCanvasImageTask(CanvasImageTaskCreateInput{
			UserID: user.ID, UserDisplayName: firstVideoTaskValue(user.DisplayName, user.Username), Source: "canvas", SourceID: projectID, NodeID: nodeID, ClientTaskID: clientID,
			Model: DesktopLayers, ChannelID: DesktopLayers, ChannelName: "Gemini Desktop", GenerationType: "edit", Feature: "拆图层", Prompt: "按原图位置拆分为背景、中景和主体三个图层", RequestBody: fmt.Sprintf("sha256:%x", sha256.Sum256(data)),
		})
		if err != nil || !created {
			return task, err
		}
		path := desktopInput(task.ID)
		if os.MkdirAll(filepath.Dir(path), 0700) != nil || os.WriteFile(path, data, 0600) != nil {
			task.Status, task.CompletedAt, task.Error = "failed", now(), "服务器保存拆层原图失败"
			return SaveCanvasImageTask(task)
		}
	}
	desktopQueue.ids = append(desktopQueue.ids, task.ID)
	go runDesktopLayers(task, format, size)
	return task, nil
}

func desktopPosition(id string) int {
	desktopQueue.Lock()
	defer desktopQueue.Unlock()
	position := slices.Index(desktopQueue.ids, id) + 1
	if desktopQueue.active != "" && position > 0 {
		position--
	}
	return position
}

func runDesktopLayers(task model.CanvasImageTask, format string, size image.Config) {
	defer func() {
		desktopQueue.Lock()
		defer desktopQueue.Unlock()
		desktopQueue.ids = slices.DeleteFunc(desktopQueue.ids, func(id string) bool { return id == task.ID })
		if desktopQueue.active == task.ID {
			desktopQueue.active = ""
		}
	}()
	ctx, cleanup, err := CanvasTaskContext("image", task.UserID, task.ID)
	if err == nil {
		defer cleanup()
		err = dispatchDesktop(ctx, &task, format, size)
	}
	if err != nil && !errors.Is(err, context.Canceled) {
		task.Status, task.CompletedAt, task.ProgressNote = "failed", now(), ""
		task.ImageURL, task.ImageURLs = "", nil
		task.Error = "Gemini 拆层失败：" + err.Error()
		task.ResponseBody += task.CompletedAt + " " + task.Error + "\n"
		if _, saveErr := SaveCanvasImageTask(task); saveErr != nil {
			log.Printf("desktop task %s: %v", task.ID, saveErr)
		}
	}
}

func desktopStage(task *model.CanvasImageTask, progress int, note string) error {
	if task.ProgressNote == note && task.Progress == progress {
		return nil
	}
	task.Progress, task.ProgressNote = progress, note
	task.ResponseBody += now() + " " + note + "\n"
	_, err := SaveCanvasImageTask(*task)
	return err
}

func dispatchDesktop(parent context.Context, task *model.CanvasImageTask, format string, size image.Config) error {
	queueDeadline := time.Now().Add(70 * time.Minute)
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	for {
		if parent.Err() != nil {
			return parent.Err()
		}
		if time.Now().After(queueDeadline) {
			return errors.New("排队超时，请手动重试")
		}
		desktopQueue.Lock()
		first := len(desktopQueue.ids) > 0 && desktopQueue.ids[0] == task.ID
		desktopQueue.Unlock()
		note := fmt.Sprintf("Gemini 排队第 %d 位", desktopPosition(task.ID))
		if first {
			settings, err := repository.GetSettings()
			if err != nil || !settings.Public.ModelChannel.DesktopEnabled {
				return errors.New("管理员已关闭桥接")
			}
			address := settings.Private.DesktopAddress
			client, err := desktopClient(address)
			if err != nil {
				return err
			}
			data, err := readDesktopInput(*task)
			if err != nil {
				return err
			}
			busy, err := streamDesktop(parent, client, address, task, format, size, data)
			if !busy {
				return err
			}
			note = "Gemini 排队第 1 位，桌面或评审占用中"
		}
		if err := desktopStage(task, 1, note); err != nil {
			return err
		}
		select {
		case <-parent.Done():
			return parent.Err()
		case <-ticker.C:
		}
	}
}

func readDesktopInput(task model.CanvasImageTask) ([]byte, error) {
	data, err := os.ReadFile(desktopInput(task.ID))
	if err != nil || fmt.Sprintf("sha256:%x", sha256.Sum256(data)) != task.RequestBody {
		return nil, errors.New("拆层原图缺失或校验失败")
	}
	return data, nil
}

func streamDesktop(parent context.Context, client *http.Client, address string, task *model.CanvasImageTask, format string, size image.Config, data []byte) (bool, error) {
	ctx, cancel := context.WithTimeout(parent, 17*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", address+"/layers?id="+url.QueryEscape(task.ID)+"&format="+format, bytes.NewReader(data))
	if err != nil {
		return false, err
	}
	// 等 Windows 取得桌面独占权再传原图，评审占用时只交换请求头。
	req.Header.Set("Expect", "100-continue")
	resp, err := client.Do(req)
	if err != nil {
		if parent.Err() != nil {
			return false, context.Canceled
		}
		return false, desktopConnError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == 409 {
		return true, nil
	}
	if resp.StatusCode != 200 {
		return false, fmt.Errorf("Windows 拒绝任务 (%d)", resp.StatusCode)
	}
	desktopQueue.Lock()
	desktopQueue.active = task.ID
	desktopQueue.Unlock()
	task.Status, task.StartedAt = "processing", now()
	dir, err := os.MkdirTemp("", "canvas-layers-")
	if err != nil {
		return false, errors.New("无法创建图层目录")
	}
	defer os.RemoveAll(dir)
	dec := json.NewDecoder(io.LimitReader(resp.Body, 132<<20))
	watchdog := time.AfterFunc(40*time.Second, cancel)
	defer watchdog.Stop()
	next := 1
	for {
		var event struct {
			ID, Note, Error string
			Progress, Layer int
			Data            []byte
			Complete        bool
		}
		if err := dec.Decode(&event); err != nil || event.ID != task.ID || ctx.Err() != nil {
			if parent.Err() != nil {
				return false, context.Canceled
			}
			return false, errors.New("桥接响应中断、超时或任务不匹配")
		}
		watchdog.Reset(40 * time.Second)
		switch {
		case event.Error != "":
			return false, errors.New(event.Error)
		case event.Complete:
			if next != 4 {
				return false, errors.New("未收到三个图层")
			}
			if err := desktopStage(task, 95, "正在校验透明度和画幅"); err != nil {
				return false, err
			}
			return false, finishDesktopLayers(ctx, task, dir, size)
		case event.Layer == next && next <= 3 && len(event.Data) > 0 && len(event.Data) <= 32<<20:
			if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", next-1)), event.Data, 0600); err != nil {
				return false, errors.New("保存图层失败")
			}
			next++
		case event.Progress > 0 && event.Progress < 95 && event.Note != "" && event.Layer == 0 && next == 1:
			if err := desktopStage(task, event.Progress, event.Note); err != nil {
				return false, err
			}
		default:
			return false, errors.New("无效的桥接响应")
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
	task.ResponseBody += task.CompletedAt + " 三层校验通过，已保存结果\n"
	return CompleteCanvasImageTask(ctx, *task)
}
