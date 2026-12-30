package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

const userModelChannelHeader = "X-User-Model-Channel-ID"

func selectAIRequestChannel(user model.AuthUser, modelName string, channelID string, userChannelID string, publicOnly bool) (model.ModelChannel, string, error) {
	userChannelID = strings.TrimSpace(userChannelID)
	if userChannelID != "" {
		channel, err := service.SelectUserLocalModelChannelForModel(user.ID, modelName, userChannelID)
		return channel, userChannelID, err
	}
	if !service.UserCanUseRemoteModelChannel(user) {
		return model.ModelChannel{}, "", fmt.Errorf("当前账号未开放云端渠道")
	}
	channel, err := service.SelectModelChannelForModel(modelName, channelID, publicOnly)
	return channel, "", err
}

func failAIChannelSelect(w http.ResponseWriter, err error, fallback string) {
	message := strings.TrimSpace(err.Error())
	switch message {
	case "当前账号未开放云端渠道", "请先登录", "缺少模型名称", "缺少模型渠道", "本地渠道不存在", "本地渠道配置不完整", "本地渠道不支持该模型", "指定模型渠道不可用", "模型未开放":
		Fail(w, message)
	default:
		Fail(w, fallback)
	}
}

func AIImagesGenerations(w http.ResponseWriter, r *http.Request) {
	proxyAIRequest(w, r, "/images/generations")
}

func AIImagesEdits(w http.ResponseWriter, r *http.Request) {
	startedAt := time.Now()
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, imageTaskFormLimit))
	if err != nil {
		Fail(w, "无法读取改图请求，请检查文件或将请求压缩至 96 MiB 以内")
		return
	}
	contentType := r.Header.Get("Content-Type")
	var modelName string
	if strings.HasPrefix(strings.ToLower(contentType), "multipart/form-data") {
		r.Body = io.NopCloser(bytes.NewReader(body))
		if err := r.ParseMultipartForm(32 << 20); err != nil {
			Fail(w, "改图表单格式无效")
			return
		}
		defer r.MultipartForm.RemoveAll()
		modelName = url.Values(r.MultipartForm.Value).Get("model")
		err = validateEditForm(r.MultipartForm)
	} else {
		var payload map[string]any
		if json.Unmarshal(body, &payload) != nil {
			Fail(w, "改图请求格式无效")
			return
		}
		modelName, _ = payload["model"].(string)
		err = validateEditJSON(payload, "")
	}
	if err != nil {
		Fail(w, err.Error())
		return
	}
	if strings.TrimSpace(modelName) == "" {
		Fail(w, "缺少模型名称")
		return
	}
	proxyParsedAIRequest(w, r, "/images/edits", startedAt, body, contentType, modelName)
}

func AIChatCompletions(w http.ResponseWriter, r *http.Request) {
	proxyAIRequest(w, r, "/chat/completions")
}

func AIResponses(w http.ResponseWriter, r *http.Request) {
	proxyAIRequest(w, r, "/responses")
}

func AIVideos(w http.ResponseWriter, r *http.Request) {
	proxyAIVideoTaskRequest(w, r)
}

func AIVideo(w http.ResponseWriter, r *http.Request, id string) {
	if serveAIVideoTask(w, r, id) {
		return
	}
	if isClientVideoTaskID(id) {
		OK(w, map[string]any{"id": id, "task_id": id, "object": "video", "status": "queued", "progress": 0})
		return
	}
	proxyAIGetRequest(w, r, "/videos/"+id)
}

func AIVideoContent(w http.ResponseWriter, r *http.Request, id string) {
	for _, adapter := range builtinAIProtocols {
		if adapter.videoContent != nil && adapter.videoContent(w, r, id) {
			return
		}
	}
	proxyAIGetRequest(w, r, "/videos/"+id+"/content")
}

func AIAudioSpeech(w http.ResponseWriter, r *http.Request) {
	proxyAIRequest(w, r, "/audio/speech")
}

func AITTSVoices(w http.ResponseWriter, r *http.Request) {
	modelName := strings.TrimSpace(r.URL.Query().Get("model"))
	if modelName == "" {
		Fail(w, "缺少模型名称")
		return
	}
	path := "/tts/voices?model=" + url.QueryEscape(modelName)
	if kind := strings.TrimSpace(r.URL.Query().Get("kind")); kind != "" {
		path += "&kind=" + url.QueryEscape(kind)
	}
	proxyAIGetRequest(w, r, path)
}

func proxyAIGetRequest(w http.ResponseWriter, r *http.Request, path string) {
	startedAt := time.Now()
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	modelName := r.URL.Query().Get("model")
	if strings.TrimSpace(modelName) == "" {
		modelName = "Agnes-Video-V2.0"
	}
	channel, _, err := selectAIRequestChannel(user, modelName, r.Header.Get("X-Model-Channel-ID"), r.Header.Get(userModelChannelHeader), false)
	if err != nil {
		log.Printf("AI proxy select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	upstreamPath := resolveAIProxyPath(channel, modelName, path)
	method := http.MethodGet
	var request *http.Request
	if service.IsMiniMaxChannel(channel) && service.IsMiniMaxTTSModelName(modelName) && strings.HasPrefix(path, "/tts/voices") {
		method = http.MethodPost
		upstreamPath = "/v1/get_voice"
		request, err = http.NewRequest(method, resolveAIProxyURL(channel, modelName, upstreamPath), strings.NewReader(`{"voice_type":"system"}`))
	} else {
		request, err = http.NewRequest(method, resolveAIProxyURL(channel, modelName, upstreamPath), nil)
	}
	if err != nil {
		Fail(w, "AI 接口请求失败")
		return
	}
	service.SetModelChannelAuthHeader(request, channel)
	if method == http.MethodPost {
		request.Header.Set("Content-Type", "application/json")
	}
	copyAIResponse(w, request, channel, aiLogContext{StartedAt: startedAt, Endpoint: path, Method: method, Model: modelName, Channel: channel, UserID: user.ID, UserDisplayName: firstNonEmpty(user.DisplayName, user.Username), RequestBody: summarizeQueryParams(r.URL.Query())}, nil)
}

func proxyAIRequest(w http.ResponseWriter, r *http.Request, path string) {
	startedAt := time.Now()
	body, contentType, modelName, err := readAIRequest(r)
	if err != nil {
		log.Printf("AI proxy request read failed: %v", err)
		Fail(w, "AI 接口请求失败")
		return
	}
	proxyParsedAIRequest(w, r, path, startedAt, body, contentType, modelName)
}

func proxyParsedAIRequest(w http.ResponseWriter, r *http.Request, path string, startedAt time.Time, body []byte, contentType, modelName string) {
	recorder, _ := w.(*canvasTaskRecorder)
	imageTask := recorder != nil && recorder.image != nil
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	videoAnalysisID := r.Header.Get("X-Canvas-Video-Analysis-ID")
	redactVideoFrames := path == "/chat/completions" && videoAnalysisID != ""
	if redactVideoFrames && !service.CanUseCanvasVideoAnalysis(videoAnalysisID, user.ID) {
		Fail(w, "视频分析已结束或不存在")
		return
	}
	channel, userChannelID, err := selectAIRequestChannel(user, modelName, r.Header.Get("X-Model-Channel-ID"), r.Header.Get(userModelChannelHeader), true)
	if err != nil {
		log.Printf("AI proxy select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	credits := 0.0
	if userChannelID == "" {
		credits, err = service.ModelCost(modelName)
		if err != nil {
			log.Printf("AI proxy read model cost failed: model=%s err=%v", modelName, err)
			Fail(w, "AI 接口请求失败")
			return
		}
		if imageTask {
			credits *= float64(recorder.image.count)
		} else {
			credits *= float64(readAIRequestCount(body, contentType, false))
		}
	}
	if serveParameterTranslation(w, r, body, path, channel, user, credits, startedAt) {
		return
	}
	upstreamPath := resolveAIProxyPath(channel, modelName, path)
	prepared, _, err := prepareAIProtocolRequest(aiProtocolRequest{
		mode: aiProtocolProxyRequest, body: body, contentType: contentType, modelName: modelName,
		channel: channel, endpoint: path, path: upstreamPath,
	})
	if err != nil {
		log.Printf("AI proxy normalize %s request failed: model=%s err=%v", prepared.failureLabel, modelName, err)
		message := "AI 接口请求失败"
		if prepared.failureLabel == "MiMo TTS" || prepared.failureLabel == "MiniMax TTS" || prepared.failureLabel == "AutoDL" {
			message = err.Error()
		}
		Fail(w, message)
		return
	}
	ctx := context.Background()
	// 直接改图随客户端取消，已接单的画布请求使用自身的任务上下文。
	directEdit := path == "/images/edits" && !imageTask
	if directEdit || r.Header.Get("X-Canvas-Node-Request") == "true" || ((path == "/chat/completions" || path == "/responses") && !imageTask) {
		ctx = r.Context()
	}
	if ctx.Err() != nil {
		return
	}
	ctx = service.WithOpenCodeSessionSeed(ctx, user.ID+":"+modelName)
	body, contentType, upstreamPath = prepared.body, prepared.contentType, prepared.path
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, service.BuildModelChannelURL(channel, upstreamPath), bytes.NewReader(body))
	if err != nil {
		log.Printf("AI proxy build request failed: url=%s err=%v", service.BuildModelChannelURL(channel, upstreamPath), err)
		Fail(w, "AI 接口请求失败")
		return
	}
	if path == "/images/generations" || path == "/images/edits" {
		channel.APIKey = service.PickModelChannelAPIKey(channel)
		log.Printf("image key rotate: channel=%s model=%s key=%s pool=%d", channel.Name, modelName, service.MaskAPIKey(channel.APIKey), len(channel.APIKeys)+1)
	}
	service.SetModelChannelAuthHeader(request, channel)
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	if service.IsUCloudChannel(channel) && (path == "/images/generations" || path == "/images/edits") {
		if err := service.PrepareUCloudImageRequest(request, channel); err != nil {
			log.Printf("AI proxy prepare UCloud image failed: model=%s err=%v", modelName, err)
			Fail(w, err.Error())
			return
		}
	}
	if service.IsUCloudChannel(channel) && path == "/audio/speech" {
		if err := service.PrepareUCloudAudioRequest(request, channel); err != nil {
			log.Printf("AI proxy prepare UCloud audio failed: model=%s err=%v", modelName, err)
			Fail(w, err.Error())
			return
		}
	}
	if credits > 0 {
		if err := service.ConsumeRequestCredits(user.ID, modelName, credits, upstreamPath, canvasImageTaskID(w)); err != nil {
			FailError(w, err)
			return
		}
	}
	refund := sync.OnceFunc(func() {
		if credits > 0 && (directEdit || ctx.Err() == nil) {
			if err := service.RefundUserCredits(user.ID, modelName, credits, upstreamPath, canvasImageTaskID(w)); err != nil {
				log.Printf("AI proxy refund credits failed: user=%s model=%s credits=%g err=%v", user.ID, modelName, credits, err)
			} else if imageTask {
				recorder.charged = false
			}
		}
	})
	var summary string
	if imageTask {
		summary = recorder.image.summary
		recorder.charged = credits > 0
		recorder.refund = refund
	} else {
		summary = summarizeAIRequest(body, contentType, redactVideoFrames)
	}
	copyAIResponse(w, request, channel, aiLogContext{
		StartedAt:       startedAt,
		Endpoint:        path,
		MediaTask:       r.Context().Value(mediaTaskKey{}) == true,
		Method:          http.MethodPost,
		Model:           modelName,
		Channel:         channel,
		UserID:          user.ID,
		UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		Credits:         credits,
		RequestBody:     summary,
	}, refund)
}

func geminiStreamRequested(body []byte) bool {
	var payload struct {
		Stream *bool `json:"stream"`
	}
	return json.Unmarshal(body, &payload) == nil && payload.Stream != nil && *payload.Stream
}

type aiLogContext struct {
	StartedAt       time.Time
	Endpoint        string
	Method          string
	Model           string
	Channel         model.ModelChannel
	UserID          string
	UserDisplayName string
	Credits         float64
	RequestBody     string
	OutcomeKnown    bool
	MediaTask       bool
	Unsettled       bool
	StreamPoints    *float64
}

func copyAIResponse(w http.ResponseWriter, request *http.Request, channel model.ModelChannel, logContext aiLogContext, onFailure func()) {
	client := service.HTTPClientForChannel(channel)
	imageTask := logContext.MediaTask && (logContext.Endpoint == "/images/edits" || logContext.Endpoint == "/images/generations")
	var response *http.Response
	var err error
	if recorder, ok := w.(*canvasTaskRecorder); imageTask && ok && recorder.image != nil && recorder.image.trace != nil {
		response, err = recorder.sendTracedImage(client, request, channel.ID, logContext)
	} else if imageTask {
		response, err = service.SendImageRequest(client, request)
	} else {
		response, err = client.Do(request)
	}
	if err != nil {
		message := "AI 接口请求失败"
		if imageTask {
			message = "生图渠道请求失败：" + service.ImageNetworkError(err)
			log.Printf("image request failed: channel=%s model=%s error=%s", channel.ID, logContext.Model, message)
		} else {
			log.Printf("AI proxy request failed: url=%s err=%v", request.URL.String(), err)
		}
		if onFailure != nil {
			onFailure()
		}
		if imageTask {
			saveAIProxyLog(logContext, 0, "", message)
			if recorder, ok := w.(*canvasTaskRecorder); ok {
				recorder.transportFailed = true
			}
			FailWithStatus(w, http.StatusBadGateway, message)
			return
		}
		saveAIProxyLog(logContext, 0, "", err.Error())
		if logContext.Endpoint == "/chat/completions" && !logContext.MediaTask {
			w.Header().Set("X-AI-Upstream-Status", "502")
		}
		Fail(w, message)
		return
	}
	defer response.Body.Close()

	if response.StatusCode >= http.StatusBadRequest {
		payload, _ := io.ReadAll(io.LimitReader(response.Body, 256*1024))
		if imageTask {
			log.Printf("image upstream error: channel=%s model=%s status=%d", channel.ID, logContext.Model, response.StatusCode)
		} else {
			log.Printf("AI upstream error: url=%s status=%d body=%s", request.URL.String(), response.StatusCode, strings.TrimSpace(string(payload)))
		}
		if onFailure != nil {
			onFailure()
		}
		saveAIProxyLog(logContext, response.StatusCode, string(payload), strings.TrimSpace(string(payload)))
		message := readUpstreamAIErrorMessage(payload, response.StatusCode)
		if service.IsTokenDanceChannel(channel) {
			message = firstNonEmpty(service.TokenDanceRecoveryMessage(response.Header.Get("TokenDance-Recovery-Action")), message)
		}
		if imageTask && response.StatusCode == http.StatusRequestEntityTooLarge {
			message = fmt.Sprintf("生图渠道拒绝过大的请求（HTTP 413，%d 字节），请压缩或减少参考图", request.ContentLength)
		}
		if imageTask {
			FailWithStatus(w, response.StatusCode, message)
			return
		}
		// 保留业务错误响应，供画布区分模型不可用、限流和鉴权失败。
		if logContext.Endpoint == "/chat/completions" && !logContext.MediaTask {
			w.Header().Set("X-AI-Upstream-Status", fmt.Sprint(response.StatusCode))
			if code := upstreamAIErrorCode(payload); code != "" {
				w.Header().Set("X-AI-Upstream-Code", code)
			}
		}
		Fail(w, message)
		return
	}

	if copyAIProtocolResponse(w, response, request, channel, logContext, onFailure) {
		return
	}

	for key, values := range response.Header {
		if strings.EqualFold(key, "Content-Length") {
			continue
		}
		for _, value := range values {
			w.Header().Add(key, value)
		}
	}
	w.WriteHeader(response.StatusCode)
	contentType := strings.ToLower(response.Header.Get("Content-Type"))
	var stream *streamOutcome
	if strings.HasPrefix(contentType, "text/event-stream") && !logContext.MediaTask {
		stream = &streamOutcome{endpoint: logContext.Endpoint}
		if channel.Billing != nil {
			stream.costPath = channel.Billing.CostPath
		}
	}
	responseBody, err := copyAIResponseBody(w, response.Body, !strings.HasPrefix(contentType, "video/"), stream)
	message := ""
	if stream != nil {
		if err == nil {
			stream.read([]byte{'\n'})
		}
		logContext.StreamPoints = stream.points
		logContext.Unsettled = !stream.completed
		if stream.failed {
			message = "流式响应失败或未完成"
		}
	}
	if err != nil {
		if logContext.Endpoint == "/images/edits" && !logContext.MediaTask && onFailure != nil {
			onFailure()
		}
		message = "上游响应传输中断"
		if recorder, ok := w.(*canvasTaskRecorder); ok && imageTask {
			recorder.transferErr = fmt.Errorf("生图渠道响应未接收完整：%s（已收到 %d 字节）", service.ImageNetworkError(err), recorder.Body.Len())
			recorder.transportFailed = true
		}
	}
	saveAIProxyLog(logContext, response.StatusCode, responseBody, message)
}

type streamOutcome struct {
	line                         []byte
	endpoint, costPath           string
	points                       *float64
	completed, failed, oversized bool
}

func (stream *streamOutcome) read(chunk []byte) {
	for len(chunk) > 0 {
		part, rest, end := bytes.Cut(chunk, []byte{'\n'})
		chunk = rest
		if len(stream.line)+len(part) > 256*1024 {
			stream.oversized = true
		} else if !stream.oversized {
			stream.line = append(stream.line, part...)
		}
		if !end {
			return
		}
		line := bytes.TrimSpace(stream.line)
		stream.line = stream.line[:0]
		if stream.oversized {
			stream.oversized = false
			if bytes.HasPrefix(line, []byte("data:")) {
				stream.failed = true
			}
			continue
		}
		data, ok := bytes.CutPrefix(line, []byte("data:"))
		if !ok {
			continue
		}
		data = bytes.TrimSpace(data)
		if len(data) == 0 || string(data) == "[DONE]" {
			continue
		}
		var event struct {
			Type     string          `json:"type"`
			Error    any             `json:"error"`
			Response json.RawMessage `json:"response"`
			Choices  []struct {
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
		}
		if json.Unmarshal(data, &event) != nil {
			stream.failed = true
			continue
		}
		terminal := event.Type == "response.completed" || event.Type == "response.failed" || event.Type == "response.incomplete"
		if stream.costPath != "" && (stream.endpoint != "/responses" || terminal) {
			points, found := service.ReadUpstreamCost(data, stream.costPath)
			if !found && terminal && len(event.Response) > 0 {
				points, found = service.ReadUpstreamCost(event.Response, stream.costPath)
			}
			if found {
				stream.points = &points
			}
		}
		if event.Error != nil || event.Type == "error" || event.Type == "response.failed" || event.Type == "response.incomplete" {
			stream.failed = true
		} else if stream.endpoint == "/chat/completions" && len(event.Choices) > 0 {
			switch strings.ToLower(event.Choices[0].FinishReason) {
			case "stop", "tool_calls", "function_call":
				stream.completed = true
			case "":
			default:
				stream.failed = true
			}
		} else if stream.endpoint == "/responses" && event.Type == "response.completed" {
			var result struct {
				Status            string
				Output            []json.RawMessage
				Error             any
				IncompleteDetails struct{ Reason string } `json:"incomplete_details"`
			}
			if json.Unmarshal(event.Response, &result) != nil || result.Output == nil || result.Error != nil ||
				result.IncompleteDetails.Reason != "" || (result.Status != "" && !strings.EqualFold(result.Status, "completed")) {
				stream.failed = true
			} else {
				stream.completed = true
			}
		}
	}
}

func copyAIResponseBody(w http.ResponseWriter, body io.Reader, capture bool, stream *streamOutcome) (string, error) {
	flusher, canFlush := w.(http.Flusher)
	buffer := make([]byte, 32*1024)
	var logBuffer strings.Builder
	for {
		n, err := body.Read(buffer)
		if n > 0 {
			if _, writeErr := w.Write(buffer[:n]); writeErr != nil {
				return logBuffer.String(), writeErr
			}
			if stream != nil {
				stream.read(buffer[:n])
			}
			if capture && logBuffer.Len() < 64*1024 {
				_, _ = logBuffer.Write(buffer[:min(n, 64*1024-logBuffer.Len())])
			}
			if canFlush {
				flusher.Flush()
			}
		}
		if err == io.EOF {
			return logBuffer.String(), nil
		}
		if err != nil {
			return logBuffer.String(), err
		}
	}
}

func saveAIProxyLog(context aiLogContext, status int, responseBody string, errorMessage string) {
	if context.StartedAt.IsZero() {
		context.StartedAt = time.Now()
	}
	if service.IsGeminiChannel(context.Channel) {
		if context.Endpoint == "/images/generations" || context.Endpoint == "/images/edits" || context.Endpoint == "/audio/speech" {
			responseBody = "[redacted Gemini media response]"
		} else if strings.TrimSpace(responseBody) != "" {
			responseBody = summarizeAIRequest([]byte(responseBody), "application/json")
		}
	}
	service.SaveAICallLog(service.AICallLogInput{
		UserID:          context.UserID,
		UserDisplayName: context.UserDisplayName,
		Endpoint:        context.Endpoint,
		Method:          context.Method,
		Model:           context.Model,
		ChannelID:       context.Channel.ID,
		ChannelName:     context.Channel.Name,
		Status:          status,
		DurationMs:      time.Since(context.StartedAt).Milliseconds(),
		Credits:         context.Credits,
		RequestBody:     context.RequestBody,
		ResponseBody:    responseBody,
		Error:           errorMessage,
		OutcomeKnown:    context.OutcomeKnown,
		MediaTask:       context.MediaTask,
		Unsettled:       context.Unsettled,
		StreamPoints:    context.StreamPoints,
		Billing:         context.Channel.Billing,
	})
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func summarizeAIRequest(body []byte, contentType string, redactVideoFrames ...bool) string {
	if strings.HasPrefix(contentType, "multipart/form-data") {
		return summarizeMultipartAIRequest(body, contentType)
	}
	var payload any
	if err := json.Unmarshal(body, &payload); err == nil {
		redactLargeImages(&payload, len(redactVideoFrames) > 0 && redactVideoFrames[0])
		if encoded, err := json.MarshalIndent(payload, "", "  "); err == nil {
			return string(encoded)
		}
	}
	return string(body)
}

func summarizeQueryParams(values map[string][]string) string {
	if len(values) == 0 {
		return ""
	}
	encoded, _ := json.MarshalIndent(values, "", "  ")
	return string(encoded)
}

func summarizeMultipartAIRequest(body []byte, contentType string) string {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return "multipart/form-data"
	}
	form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(32 << 20)
	if err != nil {
		return "multipart/form-data"
	}
	defer form.RemoveAll()
	return summarizeMultipartForm(form)
}

func summarizeMultipartForm(form *multipart.Form) string {
	summary := map[string]any{"fields": form.Value}
	files := []map[string]any{}
	for field, headers := range form.File {
		for _, header := range headers {
			files = append(files, map[string]any{"field": field, "filename": header.Filename, "size": header.Size, "contentType": header.Header.Get("Content-Type")})
		}
	}
	summary["files"] = files
	encoded, _ := json.MarshalIndent(summary, "", "  ")
	return string(encoded)
}

func upstreamAIErrorCode(payload []byte) string {
	var upstream struct {
		Error struct {
			Code string `json:"code"`
			Type string `json:"type"`
		} `json:"error"`
	}
	if json.Unmarshal(payload, &upstream) != nil {
		return ""
	}
	for _, value := range []string{upstream.Error.Code, upstream.Error.Type} {
		if value == "insufficient_quota" || value == "model_not_found" {
			return value
		}
	}
	return ""
}

func readUpstreamAIErrorMessage(body []byte, statusCode int) string {
	var payload struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Msg     string `json:"msg"`
		Message string `json:"message"`
	}
	if len(body) > 0 && json.Unmarshal(body, &payload) == nil {
		if payload.Error != nil && strings.TrimSpace(payload.Error.Message) != "" {
			return payload.Error.Message
		}
		if strings.TrimSpace(payload.Msg) != "" {
			return payload.Msg
		}
		if strings.TrimSpace(payload.Message) != "" {
			return payload.Message
		}
	}
	var textError struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &textError) == nil && strings.TrimSpace(textError.Error) != "" {
		return textError.Error
	}
	if statusCode > 0 {
		return fmt.Sprintf("AI 接口请求失败：%d", statusCode)
	}
	return "AI 接口请求失败"
}

func redactLargeImages(value *any, redactVideoFrames bool) {
	switch typed := (*value).(type) {
	case map[string]any:
		if redactVideoFrames {
			if inline, ok := typed["inlineData"].(map[string]any); ok {
				mimeType, _ := inline["mimeType"].(string)
				if data, ok := inline["data"].(string); ok && strings.HasPrefix(mimeType, "image/") {
					inline["data"] = fmt.Sprintf("[redacted media/string len=%d]", len(data))
				}
			}
		}
		for key, item := range typed {
			if text, ok := item.(string); ok && (strings.HasPrefix(text, "data:image/") || strings.HasPrefix(text, "data:video/") || strings.HasPrefix(text, "data:audio/") || len(text) > 2048 && looksLikeBase64(text)) {
				typed[key] = fmt.Sprintf("[redacted media/string len=%d]", len(text))
				continue
			}
			redactLargeImages(&item, redactVideoFrames)
			typed[key] = item
		}
	case []any:
		for index, item := range typed {
			redactLargeImages(&item, redactVideoFrames)
			typed[index] = item
		}
	}
}

func looksLikeBase64(value string) bool {
	for _, char := range value[:min(len(value), 200)] {
		if !(char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' || char >= '0' && char <= '9' || char == '+' || char == '/' || char == '=') {
			return false
		}
	}
	return true
}

func readAIRequest(r *http.Request) ([]byte, string, string, error) {
	contentType := r.Header.Get("Content-Type")
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, "", "", err
	}
	modelName := ""
	if strings.HasPrefix(contentType, "multipart/form-data") {
		modelName = readMultipartModel(body, contentType)
	} else {
		var payload struct {
			Model string `json:"model"`
		}
		_ = json.Unmarshal(body, &payload)
		modelName = payload.Model
	}
	if strings.TrimSpace(modelName) == "" {
		return nil, "", "", errMissingModel
	}
	return body, contentType, modelName, nil
}

func readMultipartModel(body []byte, contentType string) string {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return ""
	}
	reader := multipart.NewReader(bytes.NewReader(body), params["boundary"])
	form, err := reader.ReadForm(32 << 20)
	if err != nil {
		return ""
	}
	defer form.RemoveAll()
	if values := form.Value["model"]; len(values) > 0 {
		return values[0]
	}
	return ""
}

func multipartImageCount(form *multipart.Form) int {
	count := 1
	if values := form.Value["n"]; len(values) > 0 {
		_, _ = fmt.Sscan(values[0], &count)
	}
	return max(1, count)
}

func readAIRequestCount(body []byte, contentType string, video bool) int {
	count := 1
	var videoPayload map[string]any
	if strings.HasPrefix(contentType, "multipart/form-data") {
		_, params, err := mime.ParseMediaType(contentType)
		if err != nil {
			return count
		}
		form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(32 << 20)
		if err != nil {
			return count
		}
		defer form.RemoveAll()
		if video {
			count = 0
			for _, field := range []string{"seconds", "duration"} {
				if values := form.Value[field]; len(values) > 0 {
					if _, err := fmt.Sscan(values[0], &count); err == nil && count != 0 {
						break
					}
				}
			}
		} else {
			return multipartImageCount(form)
		}
	} else if video {
		count = 0
		if json.Unmarshal(body, &videoPayload) == nil {
			for _, field := range []string{"seconds", "duration", "parameters.durationSeconds"} {
				if _, err := fmt.Sscan(readStringPath(videoPayload, field), &count); err == nil && count != 0 {
					break
				}
			}
		}
	} else {
		var payload struct {
			N int `json:"n"`
		}
		_ = json.Unmarshal(body, &payload)
		count = payload.N
	}
	if video && count == -1 {
		return 15
	}
	if video && count < 1 {
		frames := readIntPath(videoPayload, "num_frames")
		frameRate := readIntPath(videoPayload, "frame_rate")
		if frames > 1 && frameRate > 0 {
			count = (frames - 1 + frameRate - 1) / frameRate
		}
	}
	if count < 1 {
		return 1
	}
	return count
}

func readAIRequestResolution(body []byte, contentType string) string {
	if strings.HasPrefix(contentType, "multipart/form-data") {
		_, params, err := mime.ParseMediaType(contentType)
		if err != nil {
			return ""
		}
		form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(32 << 20)
		if err != nil {
			return ""
		}
		defer form.RemoveAll()
		for _, field := range []string{"resolution_name", "resolution"} {
			if values := form.Value[field]; len(values) > 0 {
				return values[0]
			}
		}
		return ""
	}
	var payload map[string]any
	if json.Unmarshal(body, &payload) != nil {
		return ""
	}
	return firstNonEmpty(
		readStringPath(payload, "resolution_name"),
		readStringPath(payload, "resolution"),
		readStringPath(payload, "parameters.resolution"),
		readStringPath(payload, "_parameterTranslation.variables.resolution"),
	)
}

func resolveAIProxyURL(channel model.ModelChannel, modelName string, path string) string {
	for _, adapter := range builtinAIProtocols {
		if adapter.url != nil {
			if resolved, ok := adapter.url(channel, modelName, path); ok {
				return resolved
			}
		}
	}
	return service.BuildModelChannelURL(channel, path)
}

func agnesVideoQueryID(modelName string, path string) (string, bool) {
	if !isAgnesVideoModel(modelName) || !strings.HasPrefix(path, "/videos/") || strings.HasSuffix(path, "/content") {
		return "", false
	}
	id := strings.TrimPrefix(path, "/videos/")
	if strings.HasPrefix(id, "video_") {
		return id, true
	}
	return "", false
}

func resolveAIProxyPath(channel model.ModelChannel, modelName string, path string) string {
	for _, adapter := range builtinAIProtocols {
		if adapter.path != nil {
			if resolved, ok := adapter.path(channel, modelName, path); ok {
				return resolved
			}
		}
	}
	return path
}

func isCogVideoX3Model(modelName string) bool {
	return strings.EqualFold(strings.TrimSpace(modelName), "cogvideox-3")
}

func isAgnesVideoModel(modelName string) bool {
	return strings.Contains(strings.ToLower(strings.TrimSpace(modelName)), "agnes-video")
}

var errMissingModel = &aiError{"缺少模型名称"}

type aiError struct {
	message string
}

func (err *aiError) Error() string {
	return err.message
}
