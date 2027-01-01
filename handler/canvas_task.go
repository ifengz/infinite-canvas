package handler

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func StopCanvasTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	var input struct {
		Kind     string `json:"kind"`
		ID       string `json:"id"`
		Workflow bool   `json:"workflow"`
		Source   string `json:"source"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		Fail(w, "请求参数无效")
		return
	}
	stopped, err := service.StopCanvasTask(user.ID, input.Kind, input.ID, input.Workflow, input.Source)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"stopped": stopped})
}

const imageTaskFormLimit = 96 << 20

func AdminDesktop(w http.ResponseWriter, r *http.Request) {
	var result any
	var err error
	if r.Method == http.MethodPost {
		var input struct {
			Action, Address, ID string
			Enabled             bool
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input) != nil {
			Fail(w, "参数错误")
			return
		}
		result, err = service.DesktopAction(r.Context(), input.Action, input.Address, input.ID, input.Enabled)
	} else if id := r.URL.Query().Get("id"); id != "" {
		result, err = service.DesktopDetail(id)
	} else {
		result, err = service.DesktopDashboard(r.Context(), parseQuery(r))
	}
	if err != nil {
		Fail(w, err.Error())
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	OK(w, result)
}

func CreateDesktopLayers(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "请登录后再拆层")
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 24<<20))
	if err != nil {
		Fail(w, "原图上传失败，请检查网络和 24 MB 大小限制")
		return
	}
	q := r.URL.Query()
	task, err := service.CreateDesktopLayers(user, q.Get("project"), q.Get("node"), q.Get("task"), data, q.Get("retry") == "1")
	if err != nil {
		Fail(w, err.Error())
		return
	}
	OK(w, service.CanvasImageTaskResponse(task))
}

func CreateCanvasImageTask(w http.ResponseWriter, r *http.Request) {
	received := time.Now()
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	if strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "multipart/form-data") {
		if r.ContentLength > imageTaskFormLimit {
			Fail(w, "生图请求超过 96 MiB，请压缩或减少参考图")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, imageTaskFormLimit)
	}
	input := &imageUpload{ReadCloser: r.Body, sent: &atomic.Int64{}}
	r.Body = input
	var info imageRequestInfo
	body, contentType, endpoint, source, nodeID, sourceID, clientTaskID, prompt, channelID, feature, err := readCanvasTaskAIRequest(r, "/images/generations", &info)
	if err != nil {
		var limitErr *http.MaxBytesError
		if errors.As(err, &limitErr) {
			Fail(w, "生图请求超过 96 MiB，请压缩或减少参考图")
			return
		}
		Fail(w, err.Error())
		return
	}
	if !strings.HasPrefix(contentType, "multipart/form-data") {
		info.model = readAIModelFromBody(body, contentType)
		var payload map[string]any
		if json.Unmarshal(body, &payload) != nil || payload == nil {
			Fail(w, "生图请求格式无效")
			return
		}
		if endpoint == "/images/edits" {
			if err := validateEditJSON(payload, prompt); err != nil {
				Fail(w, err.Error())
				return
			}
		}
		info.readOptions(func(path string) string { return readStringPath(payload, path) })
		info.count = readAIRequestCount(body, contentType, false)
		info.summary = summarizeAIRequest(body, contentType)
	}
	if info.edit != nil {
		if err := info.edit.Validate(); err != nil {
			Fail(w, err.Error())
			return
		}
		info.summary = summarizeLocalEditStorageKeys(info.summary, info.editOriginalKey, info.editMaskKey)
	}
	modelName := info.model
	if strings.TrimSpace(modelName) == "" {
		Fail(w, "缺少模型名称")
		return
	}
	channelID = firstNonEmpty(channelID, r.Header.Get("X-Model-Channel-ID"))
	userChannelID := r.Header.Get(userModelChannelHeader)
	if strings.TrimSpace(channelID) == "" && strings.TrimSpace(userChannelID) == "" {
		Fail(w, "缺少模型渠道")
		return
	}
	channel, resolvedUserChannelID, err := selectAIRequestChannel(user, modelName, channelID, userChannelID, true)
	if err != nil {
		log.Printf("canvas image task select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	var attempt *service.ImageChannelAttempt
	if resolvedUserChannelID == "" && channel.ParameterTranslation == "" && (endpoint == "/images/generations" || endpoint == "/images/edits") {
		channel, attempt, err = service.RouteImageChannel(channel, modelName)
		if err != nil {
			FailError(w, err)
			return
		}
	}
	info.trace = &imageTrace{received: received, prepared: time.Now(), inputBytes: input.sent.Load()}
	task, created, err := service.CreateCanvasImageTask(service.CanvasImageTaskCreateInput{
		UserID:          user.ID,
		UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		Source:          source,
		SourceID:        sourceID,
		NodeID:          nodeID,
		ClientTaskID:    clientTaskID,
		Model:           modelName,
		Size:            info.size,
		Quality:         info.quality,
		Count:           info.count,
		ChannelID:       channel.ID,
		UserChannelID:   resolvedUserChannelID,
		ChannelName:     channel.Name,
		Billing:         channel.Billing,
		CostProvider:    channel.CostProvider,
		Prompt:          prompt,
		GenerationType:  strings.TrimPrefix(endpoint, "/images/"),
		Feature:         feature,
		Endpoint:        endpoint,
		ContentType:     contentType,
		RequestBody:     info.summary,
	})
	if err != nil {
		attempt.Finish(false, false)
		log.Printf("create canvas image task failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	info.trace.queued = time.Now()
	OK(w, service.CanvasImageTaskResponse(task))
	if !created {
		attempt.Finish(false, false)
		return
	}
	go runCanvasImageTask(task, user, body, info, channel, attempt)
}

func GetCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	task, found, err := service.GetUserCanvasImageTask(user.ID, id)
	if err != nil {
		log.Printf("read canvas image task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	if !found {
		Fail(w, "图片任务不存在")
		return
	}
	if r.URL.Query().Get("desktopInput") == "1" {
		w.Header().Set("Cache-Control", "no-store")
		original, err := service.DesktopOriginal(task)
		if err != nil {
			Fail(w, err.Error())
			return
		}
		OK(w, map[string]string{"original": original, "project": task.SourceID, "node": task.NodeID})
		return
	}
	OK(w, service.CanvasImageTaskResponse(task))
}

func UserCanvasImageTasks(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	tasks, err := service.ListUserCanvasImageTasks(user.ID, readCanvasTaskSources(r), 100)
	if err != nil {
		log.Printf("list canvas image tasks failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, tasks)
}

func BatchCanvasImageTasks(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	var request struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "图片任务参数无效")
		return
	}
	tasks, err := service.BatchUserCanvasImageTasks(user.ID, request.IDs)
	if err != nil {
		log.Printf("batch canvas image tasks failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, tasks)
}

func DeleteUserCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	if strings.TrimSpace(id) == "" {
		Fail(w, "图片任务不存在")
		return
	}
	if err := service.DeleteUserCanvasImageTask(user.ID, id); err != nil {
		log.Printf("delete canvas image task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, map[string]any{"deleted": true})
}

func CreateCanvasAudioTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	body, contentType, endpoint, _, nodeID, sourceID, clientTaskID, prompt, channelID, _, err := readCanvasTaskAIRequest(r, "/audio/speech", nil)
	if err != nil {
		Fail(w, err.Error())
		return
	}
	modelName := readAIModelFromBody(body, contentType)
	if strings.TrimSpace(modelName) == "" {
		Fail(w, "缺少模型名称")
		return
	}
	channelID = firstNonEmpty(channelID, r.Header.Get("X-Model-Channel-ID"))
	userChannelID := r.Header.Get(userModelChannelHeader)
	if strings.TrimSpace(channelID) == "" && strings.TrimSpace(userChannelID) == "" {
		Fail(w, "缺少模型渠道")
		return
	}
	channel, resolvedUserChannelID, err := selectAIRequestChannel(user, modelName, channelID, userChannelID, true)
	if err != nil {
		log.Printf("canvas audio task select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	task, err := service.CreateCanvasAudioTask(service.CanvasAudioTaskCreateInput{
		UserID:          user.ID,
		UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		SourceID:        sourceID,
		NodeID:          nodeID,
		ClientTaskID:    clientTaskID,
		Model:           modelName,
		ChannelID:       channel.ID,
		UserChannelID:   resolvedUserChannelID,
		ChannelName:     channel.Name,
		Billing:         channel.Billing,
		Prompt:          prompt,
		Endpoint:        endpoint,
		ContentType:     contentType,
		RequestBody:     summarizeAIRequest(body, contentType),
	})
	if err != nil {
		log.Printf("create canvas audio task failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, service.CanvasAudioTaskResponse(task))
	go runCanvasAudioTask(task, user, body, contentType, task.ChannelID, task.UserChannelID, channel.Billing)
}

func GetCanvasAudioTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	task, found, err := service.GetUserCanvasAudioTask(user.ID, id)
	if err != nil {
		log.Printf("read canvas audio task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	if !found {
		Fail(w, "音频任务不存在")
		return
	}
	OK(w, service.CanvasAudioTaskResponse(task))
}

const maxImageChannelSwitches = 1

func runCanvasImageTask(task model.CanvasImageTask, user model.AuthUser, body []byte, info imageRequestInfo, channel model.ModelChannel, attempt *service.ImageChannelAttempt) {
	trace := info.trace
	trace.started = time.Now()
	trace.outcome = "interrupted"
	defer trace.finish(&task, &info)
	ctx, cleanup, err := service.CanvasTaskContext("image", task.UserID, task.ID)
	if err != nil {
		attempt.Finish(false, false)
		return
	}
	defer cleanup()
	var activeAttempt *service.ImageChannelAttempt = attempt
	defer func() {
		if activeAttempt != nil {
			activeAttempt.Finish(false, false)
		}
	}()

	current := taskTime()
	task.Status = "processing"
	task.Progress = 10
	task.StartedAt = current
	task, _ = service.SaveCanvasImageTask(task)

	recorder := &canvasTaskRecorder{image: &info, imageTaskID: task.ID}
	onProgress := func(progress int) {
		if progress > task.Progress {
			task.Progress = min(progress, 99)
			task, _ = service.SaveCanvasImageTask(task)
		}
	}
	billing := channel.Billing
	requestBody := body
	canSwitch := attempt != nil && task.UserChannelID == ""
	switches := 0

	var finalPayload []byte
	var imageURLs []string
	var mimeType string
	var imageBytes int64
	var responseDetail string
	for {
		payload, status, responseContentType, execErr := executeCanvasAIRequest(ctx, user, task.Endpoint, requestBody, task.ContentType, task.ChannelID, task.UserChannelID, recorder, onProgress)
		if ctx.Err() != nil {
			return
		}
		// 原生 mask 被中转/模型拒绝（400/422 且报错指向 mask）时，换预生成的蓝标图与提示词回退重试一次。
		if info.nativeMask && len(info.markedFallback) > 0 && shouldFallbackNativeMask(status, payload) {
			if fallbackBody, fallbackCT, fbErr := nativeMaskFallbackBody(requestBody, task.ContentType, &info); fbErr == nil {
				log.Printf("native mask unsupported, fallback to marked edit: task=%q model=%q channel=%q", task.ID, task.Model, task.ChannelID)
				recorder.refundImageFailure()
				recorder.charged, recorder.refund = false, nil
				info.nativeMask = false
				task.ContentType = fallbackCT
				requestBody = fallbackBody
				payload, status, responseContentType, execErr = executeCanvasAIRequest(ctx, user, task.Endpoint, requestBody, task.ContentType, task.ChannelID, task.UserChannelID, recorder, onProgress)
				if ctx.Err() != nil {
					return
				}
			}
		}
		// 部分中转（如 Grsai nano-banana）只注册了文生图端点，/images/edits 报模型未注册但支持参考图生图：
		// 自动改用 /images/generations 携带原参考图重试一次，局部编辑仍走原有遮罩合成。
		if task.Endpoint == "/images/edits" && info.edit == nil && isImageEditModelUnregistered(status, execErr, payload) {
			if fallbackBody, buildErr := imageGenerationFallbackFromEditBody(body, task.ContentType); buildErr == nil {
				log.Printf("image edit fallback to generations: task=%q model=%q channel=%q", task.ID, task.Model, task.ChannelID)
				recorder.refundImageFailure()
				recorder.charged, recorder.refund = false, nil
				task.Endpoint = "/images/generations"
				task.ContentType = "application/json"
				requestBody = fallbackBody
				payload, status, responseContentType, execErr = executeCanvasAIRequest(ctx, user, task.Endpoint, requestBody, task.ContentType, task.ChannelID, task.UserChannelID, recorder, onProgress)
				if ctx.Err() != nil {
					return
				}
			}
		}
		if execErr != nil || status >= http.StatusBadRequest {
			log.Printf("image task transport: task=%q model=%q channel=%q status=%d interrupted=%t", task.ID, task.Model, task.ChannelID, status, execErr != nil)
		}
		if execErr != nil {
			activeAttempt.Finish(false, true)
			activeAttempt = nil
			recorder.refundImageFailure()
			trace.saveFailedCanvasImageTask(task, execErr.Error(), execErr.Error(), recorder.charged)
			return
		}
		responseDetail = fmt.Sprintf("响应大小：%d bytes；Content-Type：%s", len(payload), responseContentType)
		wrappedMessage := ""
		if status < http.StatusBadRequest {
			wrappedMessage = readWrappedTaskError(payload)
		}
		if status < http.StatusBadRequest && wrappedMessage == "" {
			translationInput, _ := service.ReadParameterTranslationInput(requestBody)
			collectAll := translationInput != nil || allAIProtocolImageResults(task.Model)
			var parseErr error
			parseStart := time.Now()
			imageURLs, mimeType, imageBytes, parseErr = imageURLsFromAIResponse(payload, responseContentType, collectAll, task.Endpoint == "/chat/completions")
			trace.parse += time.Since(parseStart)
			if parseErr == nil {
				finalPayload = payload
				break
			}
			var syntax *json.SyntaxError
			invalidJSON := len(bytes.TrimSpace(payload)) == 0 || errors.As(parseErr, &syntax)
			activeAttempt.Finish(false, invalidJSON)
			activeAttempt = nil
			if invalidJSON {
				recorder.refundImageFailure()
				trace.saveFailedCanvasImageTask(task, "生图渠道返回的 JSON 无效或不完整", responseDetail, recorder.charged)
			} else {
				trace.saveFailedCanvasImageTask(task, parseErr.Error(), responseDetail, true)
			}
			return
		}
		var msg, detail string
		if status >= http.StatusBadRequest {
			msg = readUpstreamAIErrorMessage(payload, status)
			detail = fmt.Sprintf("HTTP %d；%s", status, responseDetail)
		} else {
			msg, detail = wrappedMessage, responseDetail
		}
		if recorder.localFailed {
			activeAttempt.Finish(false, false)
			activeAttempt = nil
			trace.saveFailedCanvasImageTask(task, msg, msg, recorder.charged)
			return
		}
		chargedRecord := true
		if status >= http.StatusBadRequest {
			chargedRecord = recorder.charged
		}
		uf := service.IsImageChannelFailure(status, msg)
		activeAttempt.Finish(false, uf)
		activeAttempt = nil
		switched := false
		if canSwitch && switches < maxImageChannelSwitches && service.ShouldSwitchImageChannel(status, msg, recorder.transportFailed) {
			nextChannel, nextAttempt, nextErr := service.NextImageChannel(channel, task.Model)
			if nextErr == nil && nextAttempt != nil {
				// 当前失败尝试的平台扣费退回，下一次请求会按原逻辑重新计费，用户最终只扣一次。
				recorder.refundImageFailure()
				recorder.charged, recorder.refund = false, nil
				oldName := channel.Name
				channel, billing = nextChannel, nextChannel.Billing
				activeAttempt = nextAttempt
				switches++
				task.ChannelID, task.ChannelName = channel.ID, channel.Name
				task.Status, task.Progress = "processing", 10
				task.ProgressNote = fmt.Sprintf("原渠道「%s」繁忙或故障，已切换至「%s」继续生成，耗时可能稍长", oldName, channel.Name)
				task.Error, task.ErrorDetail = "", ""
				if task.WorkflowRef == "" {
					task.UpstreamPoints, task.AmountCNY, task.UpstreamBilling, task.CostSource = service.EstimateImageUpstreamCost(channel.Billing, channel.CostProvider, task.Model, info.size, info.quality, info.count)
				}
				task, _ = service.SaveCanvasImageTask(task)
				log.Printf("image task failover switched: task=%q model=%q from=%q to=%q", task.ID, task.Model, oldName, channel.Name)
				switched = true
			} else {
				detail += "；无可用备用渠道继续重试"
			}
		}
		if !switched {
			if switches > 0 {
				msg += "（已切换备用渠道重试仍失败）"
			}
			trace.saveFailedCanvasImageTask(task, msg, detail, chargedRecord)
			return
		}
	}
	if info.edit != nil {
		for i, source := range imageURLs {
			result, size, err := info.edit.Composite(source)
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				recorder.refundImageFailure()
				trace.saveFailedCanvasImageTask(task, "局部编辑合成失败："+err.Error(), responseDetail, recorder.charged)
				return
			}
			imageURLs[i] = result
			if i == 0 {
				mimeType, imageBytes = "image/png", size
			}
		}
	}
	if points, amount, label, ok := service.ActualUpstreamCost(billing, finalPayload); ok {
		task.UpstreamPoints, task.AmountCNY, task.UpstreamBilling, task.CostSource = points, amount, label, service.UpstreamCostSourceActual
	}
	task.Status = "completed"
	task.Progress = 100
	task.CompletedAt = taskTime()
	task.ProgressNote = ""
	task.ImageURL = imageURLs[0]
	if len(imageURLs) > 1 {
		task.ImageURLs = imageURLs
	}
	task.StorageKey = ""
	task.MimeType = mimeType
	task.Bytes = imageBytes
	task.Width = 0
	task.Height = 0
	task.Error = ""
	task.ErrorDetail = ""
	activeAttempt.Finish(true, false)
	activeAttempt = nil
	storeStart := time.Now()
	trace.outcome = "completed"
	if err := service.CompleteCanvasImageTask(ctx, task); err != nil {
		trace.outcome = "store_error"
		log.Printf("save completed image task failed: task=%q error=%T", task.ID, err)
	}
	trace.storage = time.Since(storeStart)
}

func isImageEditModelUnregistered(status int, _ error, payload []byte) bool {
	if status < http.StatusBadRequest || status >= http.StatusInternalServerError || status == http.StatusRequestTimeout || status == http.StatusTooManyRequests {
		return false
	}
	msg := strings.ToLower(readUpstreamAIErrorMessage(payload, status))
	return strings.Contains(msg, "model not register") || strings.Contains(msg, "model_not_found") || strings.Contains(msg, "model not found")
}

func imageGenerationFallbackFromEditBody(body []byte, contentType string) ([]byte, error) {
	out := map[string]any{}
	images := []string{}
	if strings.HasPrefix(strings.ToLower(contentType), "multipart/form-data") {
		_, params, err := mime.ParseMediaType(contentType)
		if err != nil {
			return nil, err
		}
		form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(32 << 20)
		if err != nil {
			return nil, err
		}
		defer form.RemoveAll()
		for _, key := range []string{"model", "prompt", "size", "quality"} {
			if values := form.Value[key]; len(values) > 0 && strings.TrimSpace(values[0]) != "" {
				out[key] = values[0]
			}
		}
		if values := form.Value["n"]; len(values) > 0 {
			if n, err := strconv.Atoi(strings.TrimSpace(values[0])); err == nil && n > 0 {
				out["n"] = n
			}
		}
		for _, header := range form.File["image"] {
			if header.Size > 32<<20 {
				return nil, errors.New("参考图过大")
			}
			file, err := header.Open()
			if err != nil {
				return nil, err
			}
			raw, err := io.ReadAll(io.LimitReader(file, (32<<20)+1))
			file.Close()
			if err != nil || len(raw) == 0 {
				return nil, errors.New("参考图读取失败")
			}
			mimeType := strings.TrimSpace(header.Header.Get("Content-Type"))
			if mimeType == "" || mimeType == "application/octet-stream" {
				mimeType = http.DetectContentType(raw)
			}
			images = append(images, "data:"+mimeType+";base64,"+base64.StdEncoding.EncodeToString(raw))
		}
	} else {
		var in map[string]any
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		for _, key := range []string{"model", "prompt", "size", "quality", "n"} {
			if v, ok := in[key]; ok {
				out[key] = v
			}
		}
		switch v := in["image"].(type) {
		case string:
			if strings.TrimSpace(v) != "" {
				images = append(images, v)
			}
		case []any:
			for _, item := range v {
				if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
					images = append(images, s)
				}
			}
		}
	}
	if len(images) == 0 || strings.TrimSpace(fmt.Sprint(out["model"])) == "" {
		return nil, errors.New("缺少参考图或模型参数")
	}
	out["image"] = images
	return json.Marshal(out)
}

func runCanvasAudioTask(task model.CanvasAudioTask, user model.AuthUser, body []byte, contentType string, channelID string, userChannelID string, billing *model.ModelChannelBilling) {
	ctx, cleanup, err := service.CanvasTaskContext("audio", task.UserID, task.ID)
	if err != nil {
		return
	}
	defer cleanup()
	current := taskTime()
	task.Status = "processing"
	task.Progress = 10
	task.StartedAt = current
	task, _ = service.SaveCanvasAudioTask(task)

	payload, status, responseContentType, err := executeCanvasAIRequest(ctx, user, task.Endpoint, body, contentType, channelID, userChannelID, &canvasTaskRecorder{}, func(progress int) {
		if progress > task.Progress {
			task.Progress = min(progress, 99)
			task, _ = service.SaveCanvasAudioTask(task)
		}
	})
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		saveFailedCanvasAudioTask(task, err.Error(), err.Error(), false)
		return
	}
	if status >= http.StatusBadRequest {
		message := readUpstreamAIErrorMessage(payload, status)
		saveFailedCanvasAudioTask(task, message, string(payload), false)
		return
	}
	if message := readWrappedTaskError(payload); message != "" {
		saveFailedCanvasAudioTask(task, message, string(payload), true)
		return
	}
	if points, amount, label, ok := service.ActualUpstreamCost(billing, payload); ok {
		task.UpstreamPoints, task.AmountCNY, task.UpstreamBilling, task.CostSource = points, amount, label, service.UpstreamCostSourceActual
	}
	mimeType := strings.TrimSpace(strings.Split(responseContentType, ";")[0])
	if mimeType == "" {
		mimeType = strings.TrimSpace(http.DetectContentType(payload))
	}
	if strings.Contains(mimeType, "json") {
		var result struct {
			Provider string `json:"provider"`
			AudioURL string `json:"audio_url"`
			MimeType string `json:"mime_type"`
		}
		if json.Unmarshal(payload, &result) == nil && result.AudioURL != "" && (result.Provider == "parameter-translation" || result.Provider == service.ModelChannelProtocolUCloud || (service.AutoDLModelKind(task.Model) == "audio" && result.Provider == service.ModelChannelProtocolAutoDL)) {
			task.Status, task.Progress, task.CompletedAt = "completed", 100, taskTime()
			task.AudioURL, task.MimeType, task.ResponseBody = result.AudioURL, result.MimeType, string(payload)
			task.Error, task.ErrorDetail = "", ""
			_, _ = service.SaveCanvasAudioTask(task)
			return
		}
		saveFailedCanvasAudioTask(task, "音频接口没有返回音频文件", string(payload), true)
		return
	}
	if task.ContentType != "" && strings.HasPrefix(task.ContentType, "audio/") {
		mimeType = task.ContentType
	}
	task.Status = "completed"
	task.Progress = 100
	task.CompletedAt = taskTime()
	task.ResponseBody = "[binary audio]"
	task.AudioURL = "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(payload)
	task.StorageKey = ""
	task.MimeType = mimeType
	task.Bytes = int64(len(payload))
	task.Error = ""
	task.ErrorDetail = ""
	_, _ = service.SaveCanvasAudioTask(task)
}

type mediaTaskKey struct{}

type imageRequestInfo struct {
	trace                         *imageTrace
	edit                          *service.ImageEditMask
	model, size, quality, summary string
	editOriginalKey, editMaskKey  string
	nativeMask                    bool
	markedFallback                []byte
	markedPrompt                  string
	count                         int
}

type canvasTaskRecorder struct {
	*httptest.ResponseRecorder
	image           *imageRequestInfo
	imageTaskID     string
	charged         bool
	refund          func()
	transferErr     error
	transportFailed bool
	localFailed     bool
}

func canvasImageTaskID(w http.ResponseWriter) string {
	if recorder, ok := w.(*canvasTaskRecorder); ok {
		return recorder.imageTaskID
	}
	return ""
}

func (r *canvasTaskRecorder) refundImageFailure() {
	if r.refund != nil {
		r.refund()
	}
}

func executeCanvasAIRequest(ctx context.Context, user model.AuthUser, endpoint string, body []byte, contentType string, channelID string, userChannelID string, recorder *canvasTaskRecorder, onProgress ...func(int)) ([]byte, int, string, error) {
	ctx = context.WithValue(ctx, mediaTaskKey{}, true)
	request := httptest.NewRequest(http.MethodPost, "http://canvas.local/api/v1"+endpoint, bytes.NewReader(body))
	request = request.WithContext(service.WithUser(ctx, user))
	request.Header.Set("X-Canvas-Node-Request", "true")
	if len(onProgress) > 0 {
		request = request.WithContext(context.WithValue(request.Context(), parameterTranslationProgressKey{}, onProgress[0]))
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	if strings.TrimSpace(userChannelID) != "" {
		request.Header.Set(userModelChannelHeader, userChannelID)
	} else if strings.TrimSpace(channelID) != "" {
		request.Header.Set("X-Model-Channel-ID", channelID)
	}
	recorder.ResponseRecorder = httptest.NewRecorder()
	recorder.transferErr, recorder.transportFailed, recorder.localFailed = nil, false, false
	recorder.refund, recorder.charged = nil, false
	if recorder.image != nil {
		proxyParsedAIRequest(recorder, request, endpoint, time.Now(), body, contentType, recorder.image.model)
	} else {
		proxyAIRequest(recorder, request, endpoint)
	}
	response := recorder.Result()
	defer response.Body.Close()
	return recorder.Body.Bytes(), response.StatusCode, response.Header.Get("Content-Type"), recorder.transferErr
}

// saveFailedCanvasImageTask 记录失败任务；charged 表示这次上游是否真的扣了费，
// 上游报错会退还算力点，记录里的扣点也要一起清掉。
func (trace *imageTrace) saveFailedCanvasImageTask(task model.CanvasImageTask, message string, detail string, charged bool) {
	task.Status = "failed"
	task.ProgressNote = ""
	task.CompletedAt = taskTime()
	task.Error = firstNonEmpty(message, "图片生成失败")
	task.ErrorDetail = detail
	task.AmountCNY = 0
	task.UpstreamPoints = 0
	task.UpstreamBilling = ""
	task.CostSource = ""
	if !charged && task.WorkflowRef == "" {
		task.Credits = 0
	}
	storeStart := time.Now()
	trace.outcome = "failed"
	if _, err := service.SaveCanvasImageTask(task); err != nil {
		trace.outcome = "store_error"
		log.Printf("save failed image task: task=%q error=%T", task.ID, err)
	}
	trace.storage = time.Since(storeStart)
}

func saveFailedCanvasAudioTask(task model.CanvasAudioTask, message string, detail string, charged bool) {
	task.Status = "failed"
	task.CompletedAt = taskTime()
	task.Error = firstNonEmpty(message, "音频生成失败")
	task.ErrorDetail = detail
	task.AmountCNY = 0
	task.UpstreamPoints = 0
	task.UpstreamBilling = ""
	task.CostSource = ""
	if !charged && task.WorkflowRef == "" {
		task.Credits = 0
	}
	_, _ = service.SaveCanvasAudioTask(task)
}

func readCanvasTaskAIRequest(r *http.Request, fallbackEndpoint string, info *imageRequestInfo) ([]byte, string, string, string, string, string, string, string, string, string, error) {
	contentType := r.Header.Get("Content-Type")
	if strings.HasPrefix(contentType, "multipart/form-data") {
		body, cleanedContentType, meta, err := stripCanvasTaskMultipartFields(r.Body, contentType, info)
		if err != nil {
			return nil, "", "", "", "", "", "", "", "", "", err
		}
		endpoint := firstNonEmpty(meta["_canvas_endpoint"], fallbackEndpoint)
		return body, cleanedContentType, endpoint, meta["_canvas_source"], meta["_canvas_node_id"], meta["_canvas_source_id"], meta["_canvas_task_id"], meta["_canvas_prompt"], meta["_canvas_channel_id"], meta["_canvas_feature"], nil
	}
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, "", "", "", "", "", "", "", "", "", err
	}
	var wrapper struct {
		Endpoint     string                 `json:"endpoint"`
		Source       string                 `json:"source"`
		NodeID       string                 `json:"nodeId"`
		SourceID     string                 `json:"sourceId"`
		ClientTaskID string                 `json:"clientTaskId"`
		TaskID       string                 `json:"taskId"`
		Prompt       string                 `json:"prompt"`
		ChannelID    string                 `json:"channelId"`
		Feature      string                 `json:"feature"`
		Edit         *service.ImageEditMask `json:"localEdit"`
		EditOrigKey  string                 `json:"editOriginalKey"`
		EditMaskKey  string                 `json:"editMaskKey"`
		RequestBody  json.RawMessage        `json:"requestBody"`
		Request      json.RawMessage        `json:"request"`
	}
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		return nil, "", "", "", "", "", "", "", "", "", err
	}
	if info != nil {
		info.edit = wrapper.Edit
		info.editOriginalKey = wrapper.EditOrigKey
		info.editMaskKey = wrapper.EditMaskKey
	}
	body := wrapper.RequestBody
	if len(body) == 0 {
		body = wrapper.Request
	}
	if len(body) == 0 {
		return nil, "", "", "", "", "", "", "", "", "", errors.New("任务请求体不能为空")
	}
	endpoint := firstNonEmpty(wrapper.Endpoint, fallbackEndpoint)
	return body, "application/json", endpoint, wrapper.Source, wrapper.NodeID, wrapper.SourceID, firstNonEmpty(wrapper.ClientTaskID, wrapper.TaskID), wrapper.Prompt, wrapper.ChannelID, wrapper.Feature, nil
}

// 只记录服务端已上传的原图/选区 URL，不重复落图，便于后台回看当次底图与蒙版。
func summarizeLocalEditStorageKeys(summary, originalKey, maskKey string) string {
	originalURL := serverStorageObjectURL(originalKey)
	maskURL := serverStorageObjectURL(maskKey)
	values := map[string]any{}
	if err := json.Unmarshal([]byte(summary), &values); err != nil {
		return summary
	}
	_, hadOriginal := values["localEditOriginalUrl"]
	_, hadMask := values["localEditMaskUrl"]
	delete(values, "localEditOriginalUrl")
	delete(values, "localEditMaskUrl")
	if originalURL == "" && maskURL == "" && !hadOriginal && !hadMask {
		return summary
	}
	if originalURL != "" {
		values["localEditOriginalUrl"] = originalURL
	}
	if maskURL != "" {
		values["localEditMaskUrl"] = maskURL
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return summary
	}
	return string(encoded)
}

var serverStorageObjectID = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

func serverStorageObjectURL(key string) string {
	const prefix = "server:"
	if !strings.HasPrefix(key, prefix) || strings.HasPrefix(key, "server:webdav:") {
		return ""
	}
	id := strings.TrimPrefix(key, prefix)
	if !serverStorageObjectID.MatchString(id) {
		return ""
	}
	return "/api/files/" + id + "/content"
}

func validateEditForm(form *multipart.Form) error {
	var files []*multipart.FileHeader
	var values []string
	for _, key := range kieImageReferenceAliasKeys() {
		files = append(files, form.File[key]...)
		values = append(values, form.Value[key]...)
	}
	if len(files)+len(values) == 0 {
		return errors.New("请添加参考图")
	}
	prompts := append(form.Value["prompt"], form.Value["_canvas_prompt"]...)
	return service.ValidateImageReferences(prompts, files, values)
}

func validateEditJSON(payload map[string]any, prompt string) error {
	prompts := []string{prompt, readStringPath(payload, "prompt"), readStringPath(payload, "_parameterTranslation.variables.prompt")}
	var refs []string
	hasReferenceField := false
	translation, _ := payload["_parameterTranslation"].(map[string]any)
	variables, _ := translation["variables"].(map[string]any)
	for _, source := range []map[string]any{payload, variables} {
		for _, key := range kieImageReferenceAliasKeys() {
			value, exists := source[key]
			if !exists {
				continue
			}
			hasReferenceField = true
			items, array := value.([]any)
			if !array {
				items = []any{value}
			}
			for _, item := range items {
				ref, _ := item.(string)
				if obj, ok := item.(map[string]any); ok {
					ref = firstNonEmpty(readStringPath(obj, "url"), readStringPath(obj, "image_url.url"), readStringPath(obj, "image_url"), readStringPath(obj, "b64_json"))
				}
				refs = append(refs, ref)
			}
		}
	}
	contents, _ := payload["contents"].([]any)
	for _, content := range contents {
		message, _ := content.(map[string]any)
		parts, _ := message["parts"].([]any)
		for _, part := range parts {
			fields, _ := part.(map[string]any)
			prompts = append(prompts, readStringPath(fields, "text"))
			for _, key := range []string{"inlineData", "inline_data"} {
				if _, exists := fields[key]; exists {
					refs = append(refs, readStringPath(fields, key+".data"))
				}
			}
		}
	}
	// APIMart 支持省略参考图转文生图，局部编辑的原图和选区另由 ImageEditMask 校验。
	if hasReferenceField && len(refs) == 0 {
		return errors.New("请添加参考图")
	}
	return service.ValidateImageReferences(prompts, nil, refs)
}

func shouldFallbackNativeMask(status int, payload []byte) bool {
	return (status == http.StatusBadRequest || status == http.StatusUnprocessableEntity) && isNativeMaskUnsupportedError(payload)
}

func isNativeMaskUnsupportedError(payload []byte) bool {
	sample := strings.ToLower(readUpstreamAIErrorMessage(payload, http.StatusBadRequest) + " " + string(payload[:min(len(payload), 2048)]))
	if !strings.Contains(sample, "mask") {
		return false
	}
	if strings.Contains(sample, "content_policy") || strings.Contains(sample, "safety system") {
		return false
	}
	for _, kw := range []string{"unsupported", "not support", "unknown", "unrecognized", "invalid", "unexpected", "not allowed", "extra field", "extra_forbidden", "not permitted"} {
		if strings.Contains(sample, kw) {
			return true
		}
	}
	return false
}

// 原生 mask 兜底：去掉 mask 文件、image 换成前端预生成的蓝标图、prompt 换回蓝标提示词，输出保持 PNG。
func nativeMaskFallbackBody(body []byte, contentType string, info *imageRequestInfo) ([]byte, string, error) {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return nil, "", err
	}
	form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(32 << 20)
	if err != nil {
		return nil, "", err
	}
	defer form.RemoveAll()
	var buffer bytes.Buffer
	writer := multipart.NewWriter(&buffer)
	for key, values := range form.Value {
		if key == "prompt" || key == "output_format" {
			continue
		}
		for _, value := range values {
			_ = writer.WriteField(key, value)
		}
	}
	prompt := info.markedPrompt
	if prompt == "" && len(form.Value["prompt"]) > 0 {
		prompt = form.Value["prompt"][0]
	}
	_ = writer.WriteField("prompt", prompt)
	_ = writer.WriteField("output_format", "png")
	wroteImage := false
	for key, headers := range form.File {
		if key == "mask" {
			continue
		}
		for _, header := range headers {
			if key == "image" {
				if wroteImage {
					continue
				}
				wroteImage = true
				partHeader := make(textproto.MIMEHeader)
				partHeader.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": "image", "filename": "marked.png"}))
				partHeader.Set("Content-Type", "image/png")
				part, err := writer.CreatePart(partHeader)
				if err != nil {
					return nil, "", err
				}
				if _, err := part.Write(info.markedFallback); err != nil {
					return nil, "", err
				}
				continue
			}
			if err := writeCanvasTaskMultipartFile(writer, key, header, false); err != nil {
				return nil, "", err
			}
		}
	}
	if !wroteImage {
		part, err := writer.CreateFormFile("image", "marked.png")
		if err != nil {
			return nil, "", err
		}
		if _, err := part.Write(info.markedFallback); err != nil {
			return nil, "", err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return buffer.Bytes(), writer.FormDataContentType(), nil
}

func stripCanvasTaskMultipartFields(raw io.Reader, contentType string, info *imageRequestInfo) ([]byte, string, map[string]string, error) {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return nil, "", nil, err
	}
	form, err := multipart.NewReader(raw, params["boundary"]).ReadForm(32 << 20)
	if err != nil {
		return nil, "", nil, err
	}
	defer form.RemoveAll()
	if info != nil {
		for _, file := range form.File["_canvas_marked_fallback"] {
			if file.Size <= 32<<20 {
				if f, openErr := file.Open(); openErr == nil {
					info.markedFallback, _ = io.ReadAll(f)
					f.Close()
				}
			}
		}
		// 内部兜底图绝不发给上游渠道。
		delete(form.File, "_canvas_marked_fallback")
	}
	if info != nil && (form.File["_canvas_original"] != nil || form.File["_canvas_mask"] != nil) {
		info.edit = &service.ImageEditMask{}
		for key, dst := range map[string]*[]byte{"_canvas_original": &info.edit.Original, "_canvas_mask": &info.edit.Mask} {
			files := form.File[key]
			if len(files) != 1 || files[0].Size > 32<<20 {
				return nil, "", nil, errors.New("局部编辑需要一张原图和一张选区，单张上限 32 MiB")
			}
			file, err := files[0].Open()
			if err != nil {
				return nil, "", nil, err
			}
			*dst, err = io.ReadAll(file)
			file.Close()
			if err != nil {
				return nil, "", nil, err
			}
			delete(form.File, key)
		}
		if keys := form.Value["_canvas_edit_original_key"]; len(keys) > 0 {
			info.editOriginalKey = keys[0]
		}
		if keys := form.Value["_canvas_edit_mask_key"]; len(keys) > 0 {
			info.editMaskKey = keys[0]
		}
	}
	if endpoints := form.Value["_canvas_endpoint"]; info != nil && len(endpoints) > 0 && endpoints[0] == "/images/edits" {
		if err := validateEditForm(form); err != nil {
			return nil, "", nil, err
		}
	}
	var buffer bytes.Buffer
	writer := multipart.NewWriter(&buffer)
	meta := map[string]string{}
	for key, values := range form.Value {
		if strings.HasPrefix(key, "_canvas_") {
			if len(values) > 0 {
				meta[key] = values[0]
			}
			delete(form.Value, key)
			continue
		}
		for _, value := range values {
			_ = writer.WriteField(key, value)
		}
	}
	for key, files := range form.File {
		for _, header := range files {
			if err := writeCanvasTaskMultipartFile(writer, key, header, info != nil); err != nil {
				_ = writer.Close()
				return nil, "", nil, err
			}
		}
	}
	if err := writer.Close(); err != nil {
		return nil, "", nil, err
	}
	if info != nil {
		info.markedPrompt = meta["_canvas_marked_prompt"]
		info.nativeMask = meta["_canvas_native_mask"] == "1" && info.edit != nil && len(info.markedFallback) > 0 && info.markedPrompt != ""
		if !info.nativeMask {
			info.markedPrompt = ""
		}
		fields := url.Values(form.Value)
		info.model = fields.Get("model")
		info.readOptions(fields.Get)
		info.count = multipartImageCount(form)
		info.summary = summarizeMultipartForm(form)
	}
	return buffer.Bytes(), writer.FormDataContentType(), meta, nil
}

func writeCanvasTaskMultipartFile(writer *multipart.Writer, field string, header *multipart.FileHeader, normalizeImage bool) error {
	file, err := header.Open()
	if err != nil {
		return err
	}
	defer file.Close()
	reader := io.Reader(file)
	mimeType, extension := "", ""
	if normalizeImage {
		buffered := bufio.NewReaderSize(file, 512)
		head, _ := buffered.Peek(512)
		mimeType, extension = canvasTaskImageType(head)
		reader = buffered
	}
	var part io.Writer
	if mimeType == "" {
		header.Header.Set("Content-Type", "application/octet-stream")
		part, err = writer.CreateFormFile(field, header.Filename)
	} else {
		filename := strings.TrimSuffix(header.Filename, filepath.Ext(header.Filename))
		if filename == "" {
			filename = "reference"
		}
		partHeader := make(textproto.MIMEHeader)
		partHeader.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": field, "filename": filename + extension}))
		partHeader.Set("Content-Type", mimeType)
		header.Filename, header.Header = filename+extension, partHeader
		part, err = writer.CreatePart(partHeader)
	}
	if err != nil {
		return err
	}
	_, err = io.Copy(part, reader)
	return err
}

func canvasTaskImageType(data []byte) (string, string) {
	switch http.DetectContentType(data) {
	case "image/jpeg":
		return "image/jpeg", ".jpg"
	case "image/png":
		return "image/png", ".png"
	case "image/webp":
		return "image/webp", ".webp"
	default:
		return "", ""
	}
}

func (info *imageRequestInfo) readOptions(get func(string) string) {
	info.size = firstNonEmpty(get("size"), get("area"), get("resolution"), get("parameters.size"), get("_parameterTranslation.variables.size"), get("generationConfig.imageConfig.imageSize"))
	info.quality = firstNonEmpty(get("quality"), get("parameters.quality"), get("_parameterTranslation.variables.quality"))
}

func readAIModelFromBody(body []byte, contentType string) string {
	if strings.HasPrefix(contentType, "multipart/form-data") {
		return readMultipartModel(body, contentType)
	}
	var payload struct {
		Model string `json:"model"`
	}
	_ = json.Unmarshal(body, &payload)
	return strings.TrimSpace(payload.Model)
}

func readWrappedTaskError(payload []byte) string {
	var root struct {
		Code    *int   `json:"code"`
		Msg     string `json:"msg"`
		Message string `json:"message"`
		Error   any    `json:"error"`
		Data    any    `json:"data"`
	}
	if len(payload) == 0 || json.Unmarshal(payload, &root) != nil {
		return ""
	}
	if root.Code != nil && *root.Code != 0 {
		return firstNonEmpty(root.Msg, root.Message, "AI 接口请求失败")
	}
	if root.Error != nil {
		if errMap, ok := root.Error.(map[string]any); ok {
			return firstNonEmpty(toStringSafe(errMap["message"]), toStringSafe(errMap["msg"]), toStringSafe(root.Error))
		}
		return toStringSafe(root.Error)
	}
	return ""
}

func imageBytesFromAIResponse(payload []byte) ([]byte, string, error) {
	candidates, _, err := imageCandidatesFromAIResponse(payload, "", false)
	if err != nil {
		return nil, "", err
	}
	for _, candidate := range candidates {
		data, mimeType, err := imageCandidateBytes(candidate)
		if err == nil && len(data) > 0 {
			return data, mimeType, nil
		}
	}
	return nil, "", errors.New("图片接口没有返回图片")
}

func imageURLsFromAIResponse(payload []byte, contentType string, collectAll bool, includeChatImages bool) ([]string, string, int64, error) {
	candidates, batch, err := imageCandidatesFromAIResponse(payload, contentType, includeChatImages)
	if err != nil {
		return nil, "", 0, err
	}
	urls := make([]string, 0, len(candidates))
	seen := map[string]bool{}
	firstMimeType := ""
	var firstBytes int64
	for _, candidate := range candidates {
		url := candidate
		mimeType := ""
		var bytes int64
		if !strings.HasPrefix(candidate, "http://") && !strings.HasPrefix(candidate, "https://") {
			data, detectedMimeType, err := imageCandidateBytes(candidate)
			if err != nil || len(data) == 0 {
				continue
			}
			mimeType = detectedMimeType
			bytes = int64(len(data))
			if !strings.HasPrefix(candidate, "data:image/") {
				url = "data:" + mimeType + ";base64," + candidate
			}
		}
		if !batch && seen[url] {
			continue
		}
		seen[url] = true
		urls = append(urls, url)
		if len(urls) == 1 {
			firstMimeType = mimeType
			firstBytes = bytes
		}
		if !collectAll && !batch {
			return urls, firstMimeType, firstBytes, nil
		}
	}
	if len(urls) == 0 {
		return nil, "", 0, errors.New("图片接口没有返回图片")
	}
	return urls, firstMimeType, firstBytes, nil
}

type serverSentJSONEvent struct {
	name string
	data any
}

func imageCandidatesFromAIResponse(payload []byte, contentType string, includeChatImages bool) ([]string, bool, error) {
	if !isServerSentEventResponse(payload, contentType) {
		var root any
		if err := json.Unmarshal(payload, &root); err != nil {
			return nil, false, err
		}
		response, _ := root.(map[string]any)
		outputs, _ := response["data"].([]any)
		if !includeChatImages && len(outputs) > 1 {
			batch := make([]string, 0, len(outputs))
			for _, output := range outputs {
				item, _ := output.(map[string]any)
				value, _ := item["url"].(string)
				if value == "" {
					value, _ = item["b64_json"].(string)
				}
				if value == "" {
					break
				}
				batch = append(batch, strings.TrimSpace(value))
			}
			if len(batch) == len(outputs) {
				return batch, true, nil
			}
		}
		return collectImageCandidates(root, 0, includeChatImages), false, nil
	}

	events, err := parseServerSentJSONEvents(payload)
	if err != nil {
		return nil, false, err
	}
	var candidates []string
	for index := len(events) - 1; index >= 0; index-- {
		event := events[index]
		encoded, _ := json.Marshal(event.data)
		if message := readWrappedTaskError(encoded); message != "" {
			return nil, false, errors.New(message)
		}
		if strings.EqualFold(event.name, "error") {
			return nil, false, errors.New("图片流式接口返回错误")
		}
		candidates = append(candidates, collectImageCandidates(event.data, 0, includeChatImages)...)
	}
	return candidates, false, nil
}

func isServerSentEventResponse(payload []byte, contentType string) bool {
	if strings.Contains(strings.ToLower(contentType), "text/event-stream") {
		return true
	}
	trimmed := bytes.TrimSpace(payload)
	return bytes.HasPrefix(trimmed, []byte("event:")) || bytes.HasPrefix(trimmed, []byte("data:"))
}

func parseServerSentJSONEvents(payload []byte) ([]serverSentJSONEvent, error) {
	normalized := strings.ReplaceAll(string(payload), "\r\n", "\n")
	events := make([]serverSentJSONEvent, 0)
	for _, block := range strings.Split(normalized, "\n\n") {
		name := ""
		dataLines := make([]string, 0)
		for _, line := range strings.Split(block, "\n") {
			switch {
			case strings.HasPrefix(line, "event:"):
				name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				dataLines = append(dataLines, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
			}
		}
		data := strings.TrimSpace(strings.Join(dataLines, "\n"))
		if data == "" || data == "[DONE]" {
			continue
		}
		var decoded any
		if err := json.Unmarshal([]byte(data), &decoded); err != nil {
			return nil, err
		}
		events = append(events, serverSentJSONEvent{name: name, data: decoded})
	}
	if len(events) == 0 {
		return nil, errors.New("图片流式接口没有返回可解析事件")
	}
	return events, nil
}

func collectImageCandidates(value any, depth int, includeChatImages bool) []string {
	if depth > 7 || value == nil {
		return nil
	}
	switch typed := value.(type) {
	case string:
		text := strings.TrimSpace(typed)
		if strings.HasPrefix(text, "http://") || strings.HasPrefix(text, "https://") || strings.HasPrefix(text, "data:image/") || looksLikeBase64(text) {
			return []string{text}
		}
		if embedded := markdownImageURLs(text); len(embedded) > 0 {
			return embedded
		}
	case []any:
		var result []string
		for _, item := range typed {
			result = append(result, collectImageCandidates(item, depth+1, includeChatImages)...)
		}
		return result
	case map[string]any:
		if thought, _ := typed["thought"].(bool); thought && typed["inlineData"] != nil {
			return nil
		}
		keys := []string{"url", "b64_json", "partial_image_b64", "image_url", "image", "image_data", "base64", "inlineData", "parts", "content", "candidates", "result", "response", "data", "output"}
		if includeChatImages {
			keys = append(keys, "choices", "message", "images")
		}
		var result []string
		for _, key := range keys {
			result = append(result, collectImageCandidates(typed[key], depth+1, includeChatImages)...)
		}
		return result
	}
	return nil
}

// markdownImageURLs 从 ![alt](url) 文本里提取图片地址，兼容聚合渠道把图片包在 Markdown 正文里返回。
func markdownImageURLs(text string) []string {
	var urls []string
	for offset := 0; ; {
		start := strings.Index(text[offset:], "![")
		if start < 0 {
			break
		}
		start += offset
		mid := strings.Index(text[start+2:], "](")
		if mid < 0 {
			offset = start + 2
			continue
		}
		mid += start + 2
		end := strings.IndexByte(text[mid+2:], ')')
		if end < 0 {
			offset = mid + 2
			continue
		}
		url := strings.TrimSpace(text[mid+2 : mid+2+end])
		if strings.HasPrefix(url, "http://") || strings.HasPrefix(url, "https://") || strings.HasPrefix(url, "data:image/") || looksLikeBase64(url) {
			urls = append(urls, url)
		}
		offset = mid + 2 + end + 1
	}
	return urls
}

func imageCandidateBytes(value string) ([]byte, string, error) {
	if strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://") {
		response, err := service.SafeProxyHTTPClient().Get(value)
		if err != nil {
			return nil, "", err
		}
		defer response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return nil, "", errors.New(response.Status)
		}
		data, err := io.ReadAll(io.LimitReader(response.Body, 32*1024*1024))
		if err != nil {
			return nil, "", err
		}
		mimeType := response.Header.Get("Content-Type")
		if !strings.HasPrefix(mimeType, "image/") {
			mimeType = generatedImageMIME(data)
		}
		return data, strings.Split(mimeType, ";")[0], nil
	}
	if strings.HasPrefix(value, "data:image/") {
		parts := strings.SplitN(value, ",", 2)
		if len(parts) != 2 {
			return nil, "", errors.New("无效图片 data url")
		}
		mimeType := strings.TrimPrefix(strings.Split(strings.TrimPrefix(parts[0], "data:"), ";")[0], " ")
		data, err := base64.StdEncoding.DecodeString(parts[1])
		return data, mimeType, err
	}
	data, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return nil, "", err
	}
	return data, generatedImageMIME(data), nil
}

func generatedImageMIME(data []byte) string {
	mimeType := http.DetectContentType(data)
	if strings.HasPrefix(mimeType, "text/") {
		var root struct {
			XMLName xml.Name `xml:"http://www.w3.org/2000/svg svg"`
		}
		if xml.Unmarshal(data, &root) == nil {
			return "image/svg+xml"
		}
	}
	return mimeType
}

func imageSize(data []byte) (int, int) {
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return config.Width, config.Height
}

func taskTime() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func AdminCanvasImageTasks(w http.ResponseWriter, r *http.Request) {
	tasks, err := service.ListAdminCanvasImageTasks(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, tasks)
}

func AdminCanvasImageTasksExport(w http.ResponseWriter, r *http.Request) {
	tasks, err := service.ExportAdminCanvasImageTasks(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, tasks)
}

func AdminCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	task, found, err := service.GetAdminCanvasImageTask(id)
	if err != nil {
		FailError(w, err)
		return
	}
	if !found {
		Fail(w, "生成记录不存在")
		return
	}
	OK(w, task)
}

func firstImagePosition(r *http.Request) string {
	if !r.URL.Query().Has("position") {
		return "0"
	}
	return r.URL.Query().Get("position")
}

// AdminCanvasImageThumb 输出生成记录的缩略图，供后台列表表格使用。
func AdminCanvasImageThumb(w http.ResponseWriter, r *http.Request, id string) {
	position, err := strconv.Atoi(firstImagePosition(r))
	if err != nil || position < 0 {
		http.Error(w, "图片序号无效", http.StatusBadRequest)
		return
	}
	data, contentType, err := service.AdminCanvasImageThumb(id, position)
	writeAdminImage(w, contentType, data, err)
}

// AdminCanvasImageMedia 输出生成记录的原图，供缩略图点开的预览使用。
func AdminCanvasImageMedia(w http.ResponseWriter, r *http.Request, id string) {
	position, err := strconv.Atoi(firstImagePosition(r))
	if err != nil || position < 0 {
		http.Error(w, "图片序号无效", http.StatusBadRequest)
		return
	}
	data, contentType, err := service.AdminCanvasImageFile(id, position)
	writeAdminImage(w, contentType, data, err)
}

func writeAdminImage(w http.ResponseWriter, contentType string, data []byte, err error) {
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		if errors.Is(err, service.ErrPrivateDesktopImage) {
			FailWithStatus(w, http.StatusForbidden, err.Error())
			return
		}
		FailWithStatus(w, http.StatusBadGateway, "生成图暂不可用")
		return
	}
	w.Header().Set("Content-Type", firstNonEmpty(contentType, http.DetectContentType(data)))
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write(data)
}

func readCanvasTaskSources(r *http.Request) []string {
	values := r.URL.Query()["source"]
	result := make([]string, 0, len(values))
	for _, value := range values {
		for _, item := range strings.Split(value, ",") {
			if strings.TrimSpace(item) != "" {
				result = append(result, strings.TrimSpace(item))
			}
		}
	}
	return result
}
