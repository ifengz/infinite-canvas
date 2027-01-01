package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	_ "image/png"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func desktopClient(address string) (*http.Client, error) {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "19447" || !net.ParseIP(u.Hostname()).IsPrivate() || address != "https://"+u.Host {
		return nil, errors.New("请填写内网 HTTPS 地址，端口为 19447")
	}
	cert, err := tls.LoadX509KeyPair("data/gemini/client.crt", "data/gemini/client.key")
	if err != nil {
		return nil, errors.New("画布未安装桥接客户端证书")
	}
	pem, err := os.ReadFile("data/gemini/server.crt")
	pool := x509.NewCertPool()
	if err != nil || !pool.AppendCertsFromPEM(pem) {
		return nil, errors.New("画布缺少有效的桥接服务证书")
	}
	transport := &http.Transport{
		DisableKeepAlives:     true,
		DialContext:           (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
		TLSHandshakeTimeout:   5 * time.Second,
		ExpectContinueTimeout: 5 * time.Second,
		ResponseHeaderTimeout: 12 * time.Second,
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS13, RootCAs: pool, Certificates: []tls.Certificate{cert}},
	}
	return &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, nil
}

const desktopStatusTTL = 15 * time.Second

type desktopStatus struct {
	Address   string
	Online    bool
	State     string
	CheckedAt string
	checked   time.Time
}

var desktopStatusCache struct {
	sync.Mutex
	value      desktopStatus
	refreshing string
	generation uint64
}

func desktopConnError(err error) error {
	if err == nil {
		return nil
	}
	var netErr net.Error
	var certErr *tls.CertificateVerificationError
	switch {
	case errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()):
		return errors.New("连接 Windows 桥接超时，请检查内网连通性及 19447 端口防火墙")
	case errors.As(err, &certErr) || strings.Contains(err.Error(), "x509:") || strings.Contains(err.Error(), "tls:"):
		return fmt.Errorf("Windows 桥接证书校验失败（%v）", err)
	default:
		return fmt.Errorf("Windows 桥接连接失败（%v）", err)
	}
}

func desktopProbe(ctx context.Context, address string) (string, error) {
	client, err := desktopClient(address)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", address+"/status", nil)
	if err != nil {
		return "", err
	}
	response, err := client.Do(req)
	if err != nil {
		return "", desktopConnError(err)
	}
	defer response.Body.Close()
	var status struct{ State string }
	if response.StatusCode != 200 || json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&status) != nil || status.State == "" {
		return "", fmt.Errorf("桥接状态响应异常（HTTP %d）", response.StatusCode)
	}
	return status.State, nil
}

func probeDesktopStatus(ctx context.Context, address string) (bool, string) {
	state, err := desktopProbe(ctx, address)
	if err != nil {
		return false, err.Error()
	}
	return true, state
}

func setDesktopStatus(address string, online bool, state string, started time.Time) {
	desktopStatusCache.Lock()
	defer desktopStatusCache.Unlock()
	// 手动测试连接期间已有更新的探测结果落库时，不用旧结果覆盖，也不覆盖其检测时间。
	if desktopStatusCache.value.checked.After(started) {
		return
	}
	desktopStatusCache.generation++
	desktopStatusCache.value = desktopStatus{Address: address, Online: online, State: state, CheckedAt: now(), checked: time.Now()}
	desktopStatusCache.refreshing = ""
}

func clearDesktopStatus() {
	desktopStatusCache.Lock()
	desktopStatusCache.generation++
	desktopStatusCache.value = desktopStatus{}
	desktopStatusCache.refreshing = ""
	desktopStatusCache.Unlock()
}

func refreshDesktopStatus(address string) {
	desktopStatusCache.Lock()
	if desktopStatusCache.refreshing == address {
		desktopStatusCache.Unlock()
		return
	}
	desktopStatusCache.generation++
	generation := desktopStatusCache.generation
	desktopStatusCache.refreshing = address
	desktopStatusCache.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		defer cancel()
		online, state := probeDesktopStatus(ctx, address)
		desktopStatusCache.Lock()
		if desktopStatusCache.generation == generation {
			desktopStatusCache.value = desktopStatus{Address: address, Online: online, State: state, CheckedAt: now(), checked: time.Now()}
			desktopStatusCache.refreshing = ""
		}
		desktopStatusCache.Unlock()
	}()
}

func DesktopDashboard(ctx context.Context, q model.Query) (map[string]any, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return nil, err
	}
	address := settings.Private.DesktopAddress
	enabled := settings.Public.ModelChannel.DesktopEnabled
	online, state, checkedAt := false, "未启用", ""
	if enabled {
		desktopStatusCache.Lock()
		cached := desktopStatusCache.value
		desktopStatusCache.Unlock()
		if cached.Address == address && cached.CheckedAt != "" {
			online, state, checkedAt = cached.Online, cached.State, cached.CheckedAt
			if time.Since(cached.checked) > desktopStatusTTL {
				refreshDesktopStatus(address)
			}
		} else {
			state = "检测中"
			refreshDesktopStatus(address)
		}
	}
	list, today, err := repository.DesktopTasks(q)
	if err != nil {
		return nil, err
	}
	success, failed, samples, seconds := 0, 0, 0, 0
	for _, task := range today {
		if task.Status == "failed" {
			failed++
		}
		if task.Status != "completed" {
			continue
		}
		success++
		start, e1 := time.Parse(time.RFC3339, task.StartedAt)
		end, e2 := time.Parse(time.RFC3339, task.CompletedAt)
		if e1 == nil && e2 == nil && !end.Before(start) {
			seconds += int(end.Sub(start).Seconds())
			samples++
		}
	}
	desktopQueue.Lock()
	defer desktopQueue.Unlock()
	positions := map[string]int{}
	for _, id := range desktopQueue.ids {
		if id != desktopQueue.active {
			positions[id] = len(positions) + 1
		}
	}
	return map[string]any{"address": address, "enabled": enabled, "online": online, "state": state, "checkedAt": checkedAt, "active": desktopQueue.active, "positions": positions, "success": success, "failed": failed, "average": seconds / max(1, samples), "tasks": list}, nil
}

func DesktopOriginal(task model.CanvasImageTask) (string, error) {
	if task.Model != DesktopLayers {
		return "", errors.New("拆层任务不存在")
	}
	data, err := readDesktopInput(task)
	if err != nil {
		// 临时原图文件已清理时，把各层按顺序叠合还原完整原图（第 0 层背景已抠掉主体，不能单独当原图）。
		if task.Status == "completed" {
			if composite, cErr := desktopLayersComposite(task.ImageURLs); cErr == nil {
				return composite, nil
			}
		}
		return "", err
	}
	return "data:" + http.DetectContentType(data) + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

func desktopLayersComposite(urls []string) (string, error) {
	if len(urls) == 0 {
		return "", errors.New("无可用拆层图层")
	}
	var canvas *image.RGBA
	for _, u := range urls {
		if i := strings.IndexByte(u, ','); i >= 0 {
			u = u[i+1:]
		}
		raw, err := base64.StdEncoding.DecodeString(u)
		if err != nil {
			return "", err
		}
		img, _, err := image.Decode(bytes.NewReader(raw))
		if err != nil {
			return "", err
		}
		if canvas == nil {
			canvas = image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
			draw.Draw(canvas, canvas.Bounds(), img, img.Bounds().Min, draw.Src)
		} else {
			draw.Draw(canvas, canvas.Bounds(), img, img.Bounds().Min, draw.Over)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, canvas, &jpeg.Options{Quality: 95}); err != nil {
		return "", err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

func DesktopDetail(id string) (map[string]any, error) {
	task, found, err := repository.GetAdminCanvasImageTask(id)
	if err != nil || !found || task.Model != DesktopLayers {
		return nil, errors.New("拆层任务不存在")
	}
	result := map[string]any{"task": task, "layerTitles": desktopTitles(task)}
	if original, err := DesktopOriginal(task); err == nil {
		result["original"] = original
	} else {
		result["inputError"] = err.Error()
	}
	project, exists, err := repository.GetUserCanvasProject(task.UserID, task.SourceID)
	if err != nil {
		return nil, err
	}
	if exists {
		var saved struct {
			Name  string
			Nodes []struct {
				ID       string
				Metadata struct {
					ImageTaskResultID string
					Layers            []json.RawMessage
				}
			}
		}
		if json.Unmarshal([]byte(project.ProjectData), &saved) == nil {
			result["project"] = saved.Name
			for _, node := range saved.Nodes {
				if node.ID == task.NodeID && node.Metadata.ImageTaskResultID == id && task.Status == "completed" && len(task.ImageURLs) >= 2 && len(node.Metadata.Layers) == len(task.ImageURLs) {
					result["saved"] = true
				}
			}
		}
	}
	return result, nil
}

func DesktopAction(ctx context.Context, action, address, id string, enabled bool) (string, error) {
	address = strings.TrimRight(strings.TrimSpace(address), "/")
	switch action {
	case "probe":
		started := time.Now()
		online, state := probeDesktopStatus(ctx, address)
		setDesktopStatus(address, online, state, started)
		if !online {
			return "", errors.New(state)
		}
		return state, nil
	case "save":
		if enabled {
			if _, err := desktopClient(address); err != nil {
				return "", err
			}
		}
		_, err := repository.UpdateSettings(now(), func(settings model.Settings) (model.Settings, error) {
			settings.Public.ModelChannel.DesktopEnabled = enabled
			settings.Private.DesktopAddress = address
			if settings.Public.ModelChannel.DefaultLayerModel == DesktopLayers {
				settings.Public.ModelChannel.DefaultLayerModel = ""
			}
			return settings, nil
		})
		if err == nil {
			clearDesktopStatus()
			if enabled {
				refreshDesktopStatus(address)
			}
		}
		return "配置已保存", err
	case "cancel", "retry":
		task, found, err := repository.GetAdminCanvasImageTask(id)
		if err != nil || !found || task.Model != DesktopLayers {
			return "", errors.New("拆层任务不存在")
		}
		if action == "cancel" {
			stopped, err := StopCanvasTask(task.UserID, "image", id, false, "canvas")
			if err != nil {
				return "", err
			}
			if !stopped {
				return "", errors.New("任务已结束")
			}
			return "任务已取消", nil
		}
		if task.Status != "failed" {
			return "", errors.New("只能重试失败的任务")
		}
		user, found, err := repository.GetUserByID(task.UserID)
		if err != nil || !found || user.Status != model.UserStatusActive {
			return "", errors.New("账号不可用")
		}
		data, err := readDesktopInput(task)
		if err != nil {
			return "", err
		}
		_, err = enqueueDesktop(model.PublicUser(user), task.SourceID, task.NodeID, id, data, &task)
		return "已重新排队", err
	default:
		return "", errors.New("不支持的操作")
	}
}
