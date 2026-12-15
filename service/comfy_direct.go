package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const comfyDirectMediaLimit = 64 << 20

var comfyDirectHTTP = &http.Client{Timeout: 10 * time.Minute}

var comfyDirectProxyHTTP = &http.Client{
	Transport: func() http.RoundTripper {
		transport := http.DefaultTransport.(*http.Transport).Clone()
		transport.Proxy = nil
		return transport
	}(),
	Timeout: 5 * time.Minute,
}

// ComfyDirectProxyClient 返回可访问内网 ComfyUI 的代理客户端，仅用于已配置的 ComfyUI 直连渠道地址。
func ComfyDirectProxyClient() *http.Client {
	return comfyDirectProxyHTTP
}

// ComfyUIChannelID 是后台「ComfyUI配置」在解析工作流时使用的虚拟系统渠道 ID。
const ComfyUIChannelID = "comfyui"

// comfyDirectMode ComfyUI 统一由后端直连，不再经过 Bridge。
func comfyDirectMode(channel model.ModelChannel) bool {
	return channel.Protocol == "comfyui"
}

func normalizeComfyUISetting(setting model.ComfyUISetting) model.ComfyUISetting {
	setting.Name = strings.TrimSpace(setting.Name)
	setting.URL = strings.TrimRight(strings.TrimSpace(setting.URL), "/")
	if setting.Timeout <= 0 {
		setting.Timeout = 600
	}
	if setting.Workflows == nil {
		setting.Workflows = []model.WorkflowEntry{}
	}
	for i := range setting.Workflows {
		entry := &setting.Workflows[i]
		if entry.Provider == "" {
			entry.Provider = "comfyui"
		}
		if entry.Kind == "" {
			entry.Kind = "workflow"
		}
		if entry.Capability == "" {
			entry.Capability = "image"
		}
		entry.WorkflowID = strings.TrimSpace(entry.WorkflowID)
		entry.Title = strings.TrimSpace(entry.Title)
		entry.ShortName = strings.TrimSpace(entry.ShortName)
		if entry.Title == "" {
			entry.Title = entry.WorkflowID
		}
		if entry.Fields == nil {
			entry.Fields = []model.WorkflowFieldMapping{}
		}
	}
	return setting
}

// comfyUIChannel 把「ComfyUI配置」转成内部工作流渠道。
func comfyUIChannel(setting model.ComfyUISetting) (model.ModelChannel, bool) {
	url := strings.TrimRight(strings.TrimSpace(setting.URL), "/")
	if !setting.Enabled || url == "" {
		return model.ModelChannel{}, false
	}
	hasWorkflow := false
	for _, entry := range setting.Workflows {
		if entry.Enabled && entry.WorkflowID != "" {
			hasWorkflow = true
			break
		}
	}
	if !hasWorkflow {
		return model.ModelChannel{}, false
	}
	name := strings.TrimSpace(setting.Name)
	if name == "" {
		name = "ComfyUI"
	}
	timeout := setting.Timeout
	if timeout <= 0 {
		timeout = 600
	}
	return model.ModelChannel{
		ID: ComfyUIChannelID, Protocol: "comfyui", Name: name, ComfyURL: url, ComfyMode: "direct",
		Timeout: timeout, Enabled: true, Workflows: setting.Workflows,
	}, true
}

func comfySystemChannels(private model.PrivateSetting) []model.ModelChannel {
	channels := append([]model.ModelChannel{}, private.Channels...)
	if channel, ok := comfyUIChannel(private.ComfyUI); ok {
		channels = append(channels, channel)
	}
	return channels
}

// comfyDirectBase 返回 ComfyUI 直连地址。
func comfyDirectBase(channel model.ModelChannel) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(channel.ComfyURL), "/")
	parsed, err := url.Parse(base)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return "", errors.New("ComfyUI 渠道未配置有效的直连地址")
	}
	return base, nil
}

// IsComfyDirectTarget 判断目标地址是否属于已配置的 ComfyUI 直连渠道。
func IsComfyDirectTarget(target string) bool {
	parsed, err := url.Parse(target)
	if err != nil || parsed.Host == "" {
		return false
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return false
	}
	if matchesComfyHost(settings.Private.ComfyUI.URL, parsed) {
		return true
	}
	for _, channel := range settings.Private.Channels {
		if channel.Protocol == "comfyui" && matchesComfyHost(channel.ComfyURL, parsed) {
			return true
		}
	}
	return false
}

func matchesComfyHost(raw string, target *url.URL) bool {
	base, err := url.Parse(strings.TrimRight(strings.TrimSpace(raw), "/"))
	return err == nil && base.Host != "" && strings.EqualFold(base.Scheme, target.Scheme) && strings.EqualFold(base.Host, target.Host)
}

// SubmitComfyDirectTask 直接把工作流提交到内网 ComfyUI，返回 prompt_id。
func SubmitComfyDirectTask(ctx context.Context, channel model.ModelChannel, entry model.WorkflowEntry, input WorkflowRunInput, overrides []WorkflowOverride) (string, error) {
	base, err := comfyDirectBase(channel)
	if err != nil {
		return "", err
	}
	if len(entry.WorkflowJSON) == 0 {
		return "", errors.New("工作流缺少 API JSON")
	}
	encoded, err := json.Marshal(entry.WorkflowJSON)
	if err != nil {
		return "", errors.New("工作流 API JSON 无效")
	}
	var workflow map[string]any
	if err := json.Unmarshal(encoded, &workflow); err != nil {
		return "", errors.New("工作流 API JSON 无效")
	}
	files, err := uploadComfyDirectMedia(ctx, base, input)
	if err != nil {
		return "", err
	}
	applyComfyDirectFields(workflow, entry, overrides, files)
	body, _ := json.Marshal(map[string]any{"prompt": workflow, "client_id": uuid.NewString()})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/prompt", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return "", fmt.Errorf("ComfyUI 提交工作流失败：%w", err)
	}
	defer response.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	var payload struct {
		PromptID   string `json:"prompt_id"`
		Error      any    `json:"error"`
		NodeErrors any    `json:"node_errors"`
	}
	_ = json.Unmarshal(data, &payload)
	if response.StatusCode < 200 || response.StatusCode >= 300 || payload.PromptID == "" {
		detail := ""
		if payload.NodeErrors != nil {
			if raw, err := json.Marshal(payload.NodeErrors); err == nil && string(raw) != "{}" && string(raw) != "null" {
				detail = string(raw)
			}
		}
		if detail == "" && payload.Error != nil {
			if raw, err := json.Marshal(payload.Error); err == nil {
				detail = string(raw)
			}
		}
		if detail == "" {
			detail = string(data)
		}
		return "", fmt.Errorf("ComfyUI 提交工作流失败 HTTP %d：%.500s", response.StatusCode, detail)
	}
	return payload.PromptID, nil
}

func uploadComfyDirectMedia(ctx context.Context, base string, input WorkflowRunInput) (map[string]string, error) {
	files := map[string]string{}
	for _, group := range []struct {
		prefix string
		values []string
	}{{"image", input.ReferenceImages}, {"video", input.ReferenceVideos}, {"audio", input.ReferenceAudios}} {
		for index, raw := range group.values {
			raw = strings.TrimSpace(raw)
			if raw == "" {
				continue
			}
			id := fmt.Sprintf("%s:%d", group.prefix, index)
			if group.prefix == "video" && strings.HasPrefix(raw, "comfy:") {
				files[id] = strings.TrimPrefix(raw, "comfy:")
				continue
			}
			name, err := uploadComfyDirectFile(ctx, base, id, raw)
			if err != nil {
				return nil, err
			}
			files[id] = name
		}
	}
	if strings.TrimSpace(input.Mask) != "" {
		name, err := uploadComfyDirectFile(ctx, base, "mask", input.Mask)
		if err != nil {
			return nil, err
		}
		files["mask"] = name
	}
	return files, nil
}

func uploadComfyDirectFile(ctx context.Context, base, mediaID, raw string) (string, error) {
	data, mimeType, err := readWorkflowMedia(ctx, raw, comfyDirectMediaLimit)
	if err != nil {
		return "", fmt.Errorf("%s：%w", mediaID, err)
	}
	if len(data) == 0 {
		return "", fmt.Errorf("%s 素材为空", mediaID)
	}
	name := "wf_" + strings.ReplaceAll(mediaID, ":", "_") + "_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12] + workflowExtension(mimeType)
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": "image", "filename": name}))
	header.Set("Content-Type", mimeType)
	part, err := writer.CreatePart(header)
	if err != nil {
		return "", err
	}
	if _, err := part.Write(data); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/upload/image", body)
	if err != nil {
		return "", err
	}
	request.Header.Set("Content-Type", writer.FormDataContentType())
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return "", fmt.Errorf("ComfyUI 上传素材失败：%w", err)
	}
	defer response.Body.Close()
	payload, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", fmt.Errorf("ComfyUI 上传素材失败 HTTP %d：%.300s", response.StatusCode, payload)
	}
	var uploaded struct {
		Name      string `json:"name"`
		Subfolder string `json:"subfolder"`
	}
	if err := json.Unmarshal(payload, &uploaded); err != nil || uploaded.Name == "" {
		return "", errors.New("ComfyUI 上传响应缺少文件名")
	}
	if uploaded.Subfolder != "" {
		return uploaded.Subfolder + "/" + uploaded.Name, nil
	}
	return uploaded.Name, nil
}

func applyComfyDirectFields(workflow map[string]any, entry model.WorkflowEntry, overrides []WorkflowOverride, files map[string]string) {
	overrideMap := make(map[string]any, len(overrides))
	for _, override := range overrides {
		overrideMap[override.NodeID+"::"+override.FieldName] = override.Value
	}
	removed := map[string]bool{}
	for _, field := range entry.Fields {
		if field.Enabled != nil && !*field.Enabled {
			continue
		}
		node, ok := workflow[field.NodeID].(map[string]any)
		if !ok {
			continue
		}
		inputs, ok := node["inputs"].(map[string]any)
		if !ok {
			inputs = map[string]any{}
		}
		value, present := overrideMap[field.NodeID+"::"+field.FieldName]
		if present {
			if media, ok := value.(map[string]any); ok {
				if mediaID, _ := media["mediaId"].(string); mediaID != "" {
					value = files[mediaID]
				}
			}
			inputs[field.FieldName] = value
		} else if comfyDirectMediaSource(field) {
			delete(inputs, field.FieldName)
			if len(inputs) == 0 {
				removed[field.NodeID] = true
			}
		}
		node["inputs"] = inputs
	}
	for nodeID := range removed {
		delete(workflow, nodeID)
	}
	if len(removed) > 0 {
		for _, rawNode := range workflow {
			node, ok := rawNode.(map[string]any)
			if !ok {
				continue
			}
			inputs, ok := node["inputs"].(map[string]any)
			if !ok {
				continue
			}
			for fieldName, value := range inputs {
				link, ok := value.([]any)
				if !ok || len(link) == 0 {
					continue
				}
				if id, ok := link[0].(string); ok && removed[id] {
					delete(inputs, fieldName)
				}
			}
		}
	}
	for nodeID, rawNode := range workflow {
		node, ok := rawNode.(map[string]any)
		if !ok {
			continue
		}
		classType, _ := node["class_type"].(string)
		normalized := strings.ToLower(strings.TrimSpace(classType))
		if normalized == "note" || strings.HasPrefix(normalized, "note:") || normalized == "markdownnote" || strings.HasPrefix(normalized, "markdownnote:") || normalized == "label" || normalized == "addlabel" || normalized == "label (rgthree)" {
			delete(workflow, nodeID)
		}
	}
}

func comfyDirectMediaSource(field model.WorkflowFieldMapping) bool {
	source := strings.ToLower(strings.TrimSpace(field.Source))
	switch source {
	case "referenceimage", "referenceimages", "image", "referencevideo", "referencevideos", "video", "referenceaudio", "referenceaudios", "audio", "mask":
		return true
	}
	if source == "" && field.SourceFromUpstream {
		switch strings.ToLower(strings.TrimSpace(field.FieldType)) {
		case "image", "video", "audio":
			return true
		}
	}
	return false
}

type comfyDirectOutput struct {
	filename  string
	subfolder string
	kind      string
}

// InterruptComfyDirectTask 通知 ComfyUI 中断指定的运行中任务（POST /interrupt）。
// ComfyUI 收到后会在当前 step 结束时中止执行，避免只能去机器上手动停止。
func InterruptComfyDirectTask(ctx context.Context, channel model.ModelChannel, promptID string) error {
	promptID = strings.TrimSpace(promptID)
	if promptID == "" {
		return nil
	}
	base, err := comfyDirectBase(channel)
	if err != nil {
		return err
	}
	body, err := json.Marshal(map[string]string{"prompt_id": promptID})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/interrupt", strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("ComfyUI 中断请求返回 HTTP %d", response.StatusCode)
	}
	return nil
}

// ComfyDirectQueueState 查询任务在 ComfyUI 队列中的位置：queued 为 true 时 position 表示前面还有几个任务。
func ComfyDirectQueueState(ctx context.Context, channel model.ModelChannel, promptID string) (queued bool, position int, err error) {
	base, err := comfyDirectBase(channel)
	if err != nil {
		return false, 0, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/queue", nil)
	if err != nil {
		return false, 0, err
	}
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return false, 0, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return false, 0, nil
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 8<<20))
	if err != nil {
		return false, 0, err
	}
	var payload struct {
		QueueRunning [][]any `json:"queue_running"`
		QueuePending [][]any `json:"queue_pending"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return false, 0, err
	}
	promptOf := func(item []any) string {
		if len(item) < 2 {
			return ""
		}
		return stringValueOf(item[1])
	}
	for _, item := range payload.QueueRunning {
		if promptOf(item) == promptID {
			return false, 0, nil
		}
	}
	for index, item := range payload.QueuePending {
		if promptOf(item) == promptID {
			return true, index + 1, nil
		}
	}
	return false, 0, nil
}

// PollComfyDirectTask 查询直连 ComfyUI 任务结果，返回可供浏览器加载的代理地址。
func PollComfyDirectTask(ctx context.Context, channel model.ModelChannel, promptID string) ([]string, bool, error) {
	base, err := comfyDirectBase(channel)
	if err != nil {
		return nil, false, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/history/"+url.PathEscape(promptID), nil)
	if err != nil {
		return nil, false, err
	}
	response, err := comfyDirectHTTP.Do(request)
	if err != nil {
		return nil, false, nil
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, false, nil
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 16<<20))
	if err != nil {
		return nil, false, nil
	}
	var payload map[string]any
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, false, nil
	}
	history, ok := payload[promptID].(map[string]any)
	if !ok {
		return nil, false, nil
	}
	status, _ := history["status"].(map[string]any)
	statusText := strings.ToLower(strings.TrimSpace(firstNonEmpty(stringValueOf(status["status_str"]), stringValueOf(status["status"]))))
	if statusText == "error" || statusText == "failed" {
		return nil, false, fmt.Errorf("ComfyUI 工作流执行失败：%s", comfyDirectErrorMessage(status))
	}
	completed := statusText == "success"
	if value, ok := status["completed"].(bool); ok && value {
		completed = true
	}
	outputs, _ := history["outputs"].(map[string]any)
	if len(outputs) > 0 && statusText == "" {
		completed = true
	}
	if !completed || len(outputs) == 0 {
		return nil, false, nil
	}
	nodeIDs := make([]string, 0, len(outputs))
	for nodeID := range outputs {
		nodeIDs = append(nodeIDs, nodeID)
	}
	sort.Strings(nodeIDs)
	var files []comfyDirectOutput
	for _, nodeID := range nodeIDs {
		collectComfyDirectOutputs(outputs[nodeID], &files)
	}
	if len(files) == 0 {
		return nil, false, errors.New("ComfyUI 没有返回可下载产物")
	}
	urls := make([]string, 0, len(files))
	for _, file := range files {
		query := url.Values{"filename": {file.filename}, "subfolder": {file.subfolder}, "type": {file.kind}}
		viewURL := base + "/view?" + query.Encode()
		// 附带 promptID 让每次任务的结果地址唯一，避免浏览器复用同名输出的旧缓存。
		urls = append(urls, "/api/proxy-image?url="+url.QueryEscape(viewURL)+"&v="+url.QueryEscape(promptID))
	}
	return urls, true, nil
}

func collectComfyDirectOutputs(value any, output *[]comfyDirectOutput) {
	switch item := value.(type) {
	case []any:
		for _, child := range item {
			collectComfyDirectOutputs(child, output)
		}
	case map[string]any:
		if filename, _ := item["filename"].(string); filename != "" {
			kind, _ := item["type"].(string)
			if kind == "" {
				kind = "output"
			}
			subfolder, _ := item["subfolder"].(string)
			*output = append(*output, comfyDirectOutput{filename: filename, subfolder: subfolder, kind: kind})
			return
		}
		keys := make([]string, 0, len(item))
		for key := range item {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			collectComfyDirectOutputs(item[key], output)
		}
	}
}

func comfyDirectErrorMessage(status map[string]any) string {
	messages, _ := status["messages"].([]any)
	for _, raw := range messages {
		entry, ok := raw.([]any)
		if !ok || len(entry) < 2 || stringValueOf(entry[0]) != "execution_error" {
			continue
		}
		detail, _ := entry[1].(map[string]any)
		message := firstNonEmpty(stringValueOf(detail["exception_message"]), stringValueOf(detail["message"]))
		if node := stringValueOf(detail["node_id"]); node != "" && message != "" {
			return fmt.Sprintf("节点 %s：%s", node, strings.TrimSpace(message))
		}
		if message != "" {
			return strings.TrimSpace(message)
		}
	}
	return "ComfyUI 工作流执行失败"
}

func stringValueOf(value any) string {
	text, _ := value.(string)
	return text
}
