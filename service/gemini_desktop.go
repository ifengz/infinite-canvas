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
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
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

func CreateDesktopLayers(user model.AuthUser, projectID, nodeID, clientID string, data []byte, retry bool) (model.CanvasImageTask, error) {
	if retry {
		prior, found, err := repository.GetUserCanvasImageTask(user.ID, clientID)
		if err != nil || !found || prior.Model != DesktopLayers || prior.Source != "canvas" || prior.SourceID != projectID || prior.NodeID != nodeID || prior.RequestBody != fmt.Sprintf("sha256:%x", sha256.Sum256(data)) {
			return model.CanvasImageTask{}, errors.New("原任务与当前图片不匹配")
		}
		if prior.Status == "failed" {
			return enqueueDesktop(user, projectID, nodeID, clientID, data, &prior)
		}
	}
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
		if _, err := readDesktopState(task); err != nil {
			return empty, err
		}
		task.Status, task.Error, task.ProgressNote, task.Progress = "queued", "", "", 0
		task.StartedAt, task.CompletedAt = "", ""
		task.CreatedAt = now()
		task.UpdatedAt = task.CreatedAt
		task.ResponseBody += task.CreatedAt + " 恢复原任务\n"
		if err := repository.RetryDesktopTask(task); err != nil {
			return empty, err
		}
	} else {
		var created bool
		task, created, err = CreateCanvasImageTask(CanvasImageTaskCreateInput{
			UserID: user.ID, UserDisplayName: firstVideoTaskValue(user.DisplayName, user.Username), Source: "canvas", SourceID: projectID, NodeID: nodeID, ClientTaskID: clientID,
			Model: DesktopLayers, ChannelID: DesktopLayers, ChannelName: "Gemini Desktop", GenerationType: "edit", Feature: "拆图层", Prompt: "按图片内容自动拆分为 2 至 6 层，保留原图位置", RequestBody: fmt.Sprintf("sha256:%x", sha256.Sum256(data)),
		})
		if err != nil || !created {
			return task, err
		}
		path := desktopInput(task.ID)
		state := desktopState{Nonce: uuid.NewString(), Binding: desktopBinding(task)}
		if os.MkdirAll(path+".layers", 0700) != nil || os.WriteFile(path, data, 0600) != nil || state.save(path+".layers") != nil {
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

// 任务只由画布服务器发放一次发送许可。中断后，Windows 只能找回原对话。
type desktopState struct {
	Binding string
	Nonce   string
	Issued  bool
	Topic   string
	Titles  []string
	Hashes  []string
}

var desktopTopic = regexp.MustCompile("^https://gemini[.]google[.]com/app/[a-zA-Z0-9_-]{1,128}$")

func desktopBinding(task model.CanvasImageTask) string {
	key, _ := json.Marshal([]string{task.ID, task.UserID, task.SourceID, task.NodeID, task.RequestBody})
	return fmt.Sprintf("%x", sha256.Sum256(key))
}

func validDesktopTitles(titles []string) bool {
	if len(titles) < 2 || len(titles) > 6 {
		return false
	}
	for i, title := range titles {
		if title == "" || strings.TrimSpace(title) != title || utf8.RuneCountInString(title) > 24 || strings.ContainsAny(title, "\r\n\t|") || slices.Contains(titles[:i], title) {
			return false
		}
	}
	return true
}

func readDesktopState(task model.CanvasImageTask) (desktopState, error) {
	var s desktopState
	raw, err := os.ReadFile(filepath.Join(desktopInput(task.ID)+".layers", "state.json"))
	if err != nil || json.Unmarshal(raw, &s) != nil || s.Binding != desktopBinding(task) || uuid.Validate(s.Nonce) != nil ||
		s.Topic != "" && (!s.Issued || !desktopTopic.MatchString(s.Topic)) || len(s.Titles) > 0 && (s.Topic == "" || !validDesktopTitles(s.Titles)) || len(s.Hashes) > len(s.Titles) {
		return desktopState{}, errors.New("缺少可信的原任务记录，无法续传。如需重新生成，请选中原图发起新拆层")
	}
	return s, nil
}

func (s desktopState) save(dir string) error {
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	return writeDesktopFile(filepath.Join(dir, "state.json"), raw)
}

func writeDesktopFile(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return err
	}
	// Linux 掉电后也要保留发送许可的目录项。
	if runtime.GOOS != "windows" {
		dir, err := os.Open(filepath.Dir(path))
		if err != nil {
			return err
		}
		defer dir.Close()
		return dir.Sync()
	}
	return nil
}

func desktopTitles(task model.CanvasImageTask) []string {
	if state, err := readDesktopState(task); err == nil && len(state.Titles) == len(task.ImageURLs) {
		return state.Titles
	}
	if len(task.ImageURLs) == 3 && task.Prompt == "按原图位置拆分为背景、中景和主体三个图层" {
		return []string{"背景", "中景", "主体"}
	}
	return nil
}

func resumeInterruptedDesktop(stamp string) {
	tasks, err := repository.InterruptedDesktopTasks(stamp)
	if err != nil {
		log.Printf("读取中断的拆层任务失败: %v", err)
		return
	}
	for _, task := range tasks {
		state, err := readDesktopState(task)
		if err != nil || !state.Issued {
			continue
		}
		if _, err := DesktopAction(context.Background(), "retry", "", task.ID, false); err != nil {
			log.Printf("恢复拆层任务 %s 失败: %v", task.ID, err)
		}
	}
}

// 先持久化，再确认。即使确认请求的响应丢失，也只允许读回这笔任务。
func (s *desktopState) permit(ctx context.Context, dir string, client *http.Client, address, challenge string) error {
	if s.Issued || uuid.Validate(challenge) != nil {
		return errors.New("发送许可重复或无效")
	}
	s.Issued = true
	if err := s.save(dir); err != nil {
		return errors.New("保存发送许可失败")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address+"/v2/permit", nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-Desktop-Challenge", challenge)
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("无法确认发送许可，重试只会核对原对话")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		return errors.New("发送许可已失效，重试只会核对原对话")
	}
	return nil
}

var errDesktopInterrupted = errors.New("桥接响应中断或超时")
var errDesktopDownload = errors.New("图层下载失败")

func streamDesktop(parent context.Context, client *http.Client, address string, task *model.CanvasImageTask, format string, size image.Config, data []byte) (bool, error) {
	dir := desktopInput(task.ID) + ".layers"
	state, err := readDesktopState(*task)
	if err != nil {
		return false, err
	}
	// 重启可能发生在图层文件已落盘、进度还没写入数据库之间。
	if len(state.Hashes) > 0 {
		base, err := os.ReadFile(filepath.Join(dir, "layer-0.bin"))
		if err != nil || fmt.Sprintf("%x", sha256.Sum256(base)) != state.Hashes[0] {
			return false, errors.New("已保存背景层校验失败")
		}
		cfg, kind, err := image.DecodeConfig(bytes.NewReader(base))
		if err != nil {
			return false, errors.New("背景层损坏")
		}
		task.Width, task.Height, task.MimeType, task.Bytes = cfg.Width, cfg.Height, "image/"+kind, int64(len(base))
	}
	ctx, cancel := context.WithTimeout(parent, 23*time.Minute)
	defer cancel()
	for attempt := 0; ; attempt++ {
		if len(state.Titles) > 0 && len(state.Hashes) == len(state.Titles) {
			return false, finishDesktopLayers(ctx, task, dir, state)
		}
		busy, err := state.receive(ctx, client, address, task, format, size, data, dir)
		// 断流后，旧的桌面进程可能还在退出。仅重试不带原图的续传请求。
		for wait := 0; busy && attempt > 0 && wait < 5; wait++ {
			select {
			case <-ctx.Done():
				return false, ctx.Err()
			case <-time.After(2 * time.Second):
				busy, err = state.receive(ctx, client, address, task, format, size, nil, dir)
			}
		}
		if parent.Err() != nil {
			return false, context.Canceled
		}
		if busy && attempt > 0 {
			return false, errors.New("桌面暂时占用，已保留下载进度，请稍后重试")
		}
		if err == nil || attempt > 0 || state.Topic == "" || ctx.Err() != nil || (!errors.Is(err, errDesktopInterrupted) && !errors.Is(err, errDesktopDownload)) {
			return busy, err
		}
		if err := desktopStage(task, task.Progress, fmt.Sprintf("%v，正在从原对话恢复第 %d 层", err, len(state.Hashes)+1)); err != nil {
			return false, err
		}
	}
}

func (s *desktopState) receive(parent context.Context, client *http.Client, address string, task *model.CanvasImageTask, format string, size image.Config, data []byte, dir string) (bool, error) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	query := url.Values{"id": {task.ID}, "format": {format}, "nonce": {s.Nonce}}
	if s.Issued {
		query.Set("resume", "1")
		query.Set("topic", s.Topic)
		query.Set("skip", strconv.Itoa(len(s.Hashes)))
		data = nil
	}
	req, err := http.NewRequestWithContext(ctx, "POST", address+"/v2/layers?"+query.Encode(), bytes.NewReader(data))
	if err != nil {
		return false, err
	}
	req.Header.Set("Expect", "100-continue")
	resp, err := client.Do(req)
	if err != nil {
		// URL 查询参数含私有会话标识，只把底层连接错误返回给画布。
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			err = urlErr.Err
		}
		return false, desktopConnError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == 409 {
		return true, nil
	}
	if resp.StatusCode == 404 {
		return false, errors.New("请升级 Windows 桥接以支持自动分层")
	}
	if resp.StatusCode != 200 {
		return false, fmt.Errorf("Windows 拒绝任务 (%d)", resp.StatusCode)
	}
	desktopQueue.Lock()
	desktopQueue.active = task.ID
	desktopQueue.Unlock()
	if task.StartedAt == "" {
		task.StartedAt = now()
	}
	task.Status = "processing"
	dec := json.NewDecoder(io.LimitReader(resp.Body, 260<<20))
	watchdog := time.AfterFunc(40*time.Second, cancel)
	defer watchdog.Stop()
	bound, planned := false, false
	for {
		var event struct {
			ID, Note, Error, Challenge, Topic string
			Titles                            []string
			Progress, Layer                   int
			Data                              []byte
			Complete, RetryDownload           bool
		}
		if err := dec.Decode(&event); err != nil || ctx.Err() != nil {
			return false, errDesktopInterrupted
		}
		if event.ID != task.ID {
			return false, errors.New("桥接任务不匹配")
		}
		watchdog.Reset(40 * time.Second)
		switch {
		case event.Error != "":
			if event.RetryDownload && planned {
				return false, fmt.Errorf("%w：%s", errDesktopDownload, event.Error)
			}
			return false, errors.New(event.Error)
		case event.Challenge != "":
			if err := s.permit(ctx, dir, client, address, event.Challenge); err != nil {
				return false, err
			}
			if err := desktopStage(task, 23, "已发放一次发送许可，正在确认会话"); err != nil {
				return false, err
			}
		case event.Topic != "":
			if !s.Issued || bound || !desktopTopic.MatchString(event.Topic) || s.Topic != "" && event.Topic != s.Topic {
				return false, errors.New("原会话不匹配")
			}
			s.Topic, bound = event.Topic, true
			if err := s.save(dir); err != nil {
				return false, errors.New("保存会话记录失败")
			}
		case event.Titles != nil:
			if !bound || planned || !validDesktopTitles(event.Titles) || len(s.Titles) > 0 && !slices.Equal(s.Titles, event.Titles) {
				return false, errors.New("图层清单无效或已变化")
			}
			s.Titles, planned = event.Titles, true
			if err := s.save(dir); err != nil {
				return false, errors.New("保存图层清单失败")
			}
			if err := desktopStage(task, max(48, task.Progress), "已确认图层："+strings.Join(s.Titles, "、")); err != nil {
				return false, err
			}
		case event.Complete:
			if !planned || len(s.Hashes) != len(s.Titles) {
				return false, errors.New("未收到完整图层")
			}
			return false, finishDesktopLayers(ctx, task, dir, *s)
		case planned && event.Layer == len(s.Hashes)+1 && event.Layer <= len(s.Titles):
			if err := s.accept(task, dir, size, event.Data); err != nil {
				return false, err
			}
			n := len(s.Hashes)
			if err := desktopStage(task, 50+44*n/len(s.Titles), fmt.Sprintf("已校验并保存 %d/%d 层 · %s", n, len(s.Titles), s.Titles[n-1])); err != nil {
				return false, err
			}
		case event.Progress > 0 && event.Progress < 95 && event.Note != "" && event.Layer == 0 && len(event.Data) == 0:
			if event.Progress >= task.Progress {
				if err := desktopStage(task, event.Progress, event.Note); err != nil {
					return false, err
				}
			}
		default:
			return false, errors.New("无效的桥接响应或图层顺序")
		}
	}
}

func (s *desktopState) accept(task *model.CanvasImageTask, dir string, source image.Config, data []byte) error {
	i := len(s.Hashes)
	hash := fmt.Sprintf("%x", sha256.Sum256(data))
	if len(data) == 0 || len(data) > 32<<20 || slices.Contains(s.Hashes, hash) {
		return fmt.Errorf("%w：第 %d 层缺失、重复或超过 32 MB", errDesktopDownload, i+1)
	}
	if err := validateDesktopLayer(task, source, i, data); err != nil {
		return fmt.Errorf("%w：第 %d 层，%v", errDesktopDownload, i+1, err)
	}
	if err := writeDesktopFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i)), data); err != nil {
		return errors.New("保存图层失败")
	}
	s.Hashes = append(s.Hashes, hash)
	if err := s.save(dir); err != nil {
		return errors.New("保存拆层进度失败")
	}
	return nil
}

func validateDesktopLayer(task *model.CanvasImageTask, source image.Config, i int, data []byte) error {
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
	return nil
}

func finishDesktopLayers(ctx context.Context, task *model.CanvasImageTask, dir string, state desktopState) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if !validDesktopTitles(state.Titles) || len(state.Hashes) != len(state.Titles) {
		return errors.New("图层清单不完整")
	}
	urls := make([]string, len(state.Hashes))
	for i, hash := range state.Hashes {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		data, err := os.ReadFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i)))
		if err != nil || fmt.Sprintf("%x", sha256.Sum256(data)) != hash {
			return fmt.Errorf("第 %d 层保存校验失败", i+1)
		}
		urls[i] = "data:" + http.DetectContentType(data) + ";base64," + base64.StdEncoding.EncodeToString(data)
	}
	task.ImageURLs, task.ImageURL = urls, urls[0]
	task.Status, task.Progress, task.ProgressNote, task.CompletedAt = "completed", 100, "", now()
	task.ResponseBody += fmt.Sprintf("%s %d 层校验通过，已保存结果\n", task.CompletedAt, len(urls))
	if err := CompleteCanvasImageTask(ctx, *task); err != nil {
		return err
	}
	for i := range urls {
		if err := os.Remove(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i))); err != nil {
			log.Printf("清理拆层缓存 %s: %v", task.ID, err)
		}
	}
	return nil
}
