package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"io"
	"log"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var imageMention = regexp.MustCompile(`@图片([0-9]+)`)

type imageRoute struct{ channel, model string }

type imageHealth struct {
	failures int
	recent   [2]time.Time
	retryAt  time.Time
	probing  bool
}

var imageRoutes = struct {
	sync.Mutex
	states map[imageRoute]*imageHealth
}{states: make(map[imageRoute]*imageHealth)}

type ImageChannelAttempt struct {
	route imageRoute
	state *imageHealth
	probe bool
}

// 冷却结束后只放行一个真实请求。保留旧状态的指针，避免迟到的响应覆盖新一轮冷却。
func reserveImageChannel(channelID, modelName string) *ImageChannelAttempt {
	imageRoutes.Lock()
	defer imageRoutes.Unlock()
	key := imageRoute{channelID, modelName}
	state := imageRoutes.states[key]
	if state == nil {
		state = &imageHealth{}
		imageRoutes.states[key] = state
	}
	if state.probing || time.Now().Before(state.retryAt) {
		return nil
	}
	state.probing = !state.retryAt.IsZero()
	return &ImageChannelAttempt{route: key, state: state, probe: state.probing}
}

// RouteImageChannel 仅在新任务入库前选择同模型兼容渠道。用户自建渠道和自定义请求不参加调度。
func RouteImageChannel(preferred model.ModelChannel, modelName string) (model.ModelChannel, *ImageChannelAttempt, error) {
	if attempt := reserveImageChannel(preferred.ID, modelName); attempt != nil {
		return preferred, attempt, nil
	}
	return NextImageChannel(preferred, modelName)
}

// NextImageChannel 在任务执行中切换：复用同一套兼容与冷却规则挑选另一个可用渠道。
func NextImageChannel(preferred model.ModelChannel, modelName string) (model.ModelChannel, *ImageChannelAttempt, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return model.ModelChannel{}, nil, err
	}
	channels := normalizePrivateSetting(settings.Private).Channels
	for _, candidate := range modelChannelsForModel(channels, modelName) {
		if candidate.ID == preferred.ID || !compatibleImageRoute(candidate, preferred, modelName) {
			continue
		}
		if attempt := reserveImageChannel(candidate.ID, modelName); attempt != nil {
			log.Printf("image route switched: model=%q from=%q to=%q", modelName, preferred.ID, candidate.ID)
			return candidate, attempt, nil
		}
	}
	return model.ModelChannel{}, nil, safeMessageError{message: "该模型的可用渠道正在冷却或恢复中，请稍后重试或更换模型"}
}

func compatibleImageRoute(candidate, preferred model.ModelChannel, modelName string) bool {
	if candidate.Protocol != preferred.Protocol || candidate.ParameterTranslation != "" || candidate.ModelCapabilities[modelName] != preferred.ModelCapabilities[modelName] {
		return false
	}
	// 同一 minimax 协议下，官方与 Metaso 的尺寸字段和返回格式不同。
	return IsMiniMaxOfficialImageChannel(candidate, modelName) == IsMiniMaxOfficialImageChannel(preferred, modelName) &&
		IsMiniMaxMetasoImageChannel(candidate, modelName) == IsMiniMaxMetasoImageChannel(preferred, modelName)
}

// Finish 仅统计真实的渠道故障。取消、输入错误和本地异常只释放试用名额。
func (attempt *ImageChannelAttempt) Finish(success, upstreamFailure bool) {
	if attempt == nil {
		return
	}
	imageRoutes.Lock()
	defer imageRoutes.Unlock()
	key, state := attempt.route, attempt.state
	if imageRoutes.states[key] != state {
		return
	}
	state.probing = false
	if success {
		if attempt.probe {
			log.Printf("image route recovered: model=%q channel=%q", key.model, key.channel)
		}
		*state = imageHealth{}
		return
	}
	if !upstreamFailure {
		return
	}
	now := time.Now()
	if attempt.probe {
		state.failures++
	} else {
		oldest := state.recent[0]
		state.recent = [2]time.Time{state.recent[1], now}
		if oldest.IsZero() || now.Sub(oldest) > 10*time.Minute {
			return
		}
		state.failures = 3
	}
	delays := [...]time.Duration{15 * time.Minute, time.Hour, 6 * time.Hour, 24 * time.Hour}
	delay := delays[min(state.failures-3, len(delays)-1)]
	imageRoutes.states[key] = &imageHealth{failures: state.failures, retryAt: now.Add(delay)}
	log.Printf("image route paused: model=%q channel=%q failures=%d delay=%s", key.model, key.channel, state.failures, delay)
}

var imageChannelFailureText = regexp.MustCompile(`(?i)excessive system load|insufficient credits`)

// IsImageChannelFailure 判断失败是否算渠道故障：5xx、408、429，以及中转在 200/4xx 响应体里带出的余额和负载类故障。
// 「generate failed」同一时段同渠道别的提示词能成功，属于输入问题，不计入。
// shortcut: 响应体只认余额和负载两种文案，图片记录里出现新的渠道故障文案时再加。
func IsImageChannelFailure(status int, message string) bool {
	return status >= http.StatusInternalServerError || status == http.StatusRequestTimeout || status == http.StatusTooManyRequests ||
		imageChannelFailureText.MatchString(message)
}

// ShouldSwitchImageChannel 只切上游已明确拒绝的故障（429/5xx/408/负载/余额）；
// 超时和断流可能已在上游出图扣费，不在任务内自动重试。
func ShouldSwitchImageChannel(status int, message string, transportFailed bool) bool {
	return !transportFailed && IsImageChannelFailure(status, message)
}

// EstimateImageUpstreamCost 计算渠道规则优先、成本价表兜底的上游预估成本。
func EstimateImageUpstreamCost(billing *model.ModelChannelBilling, costProvider, modelName, size, quality string, count int) (points, amount float64, label, source string) {
	points, amount, label = ChannelUpstreamCost(billing, count, 0)
	if label != "" {
		source = UpstreamCostSourceChannel
	} else if amount, label = PriceUpstreamCost(modelName, costProvider, size, quality, max(count, 1)); label != "" {
		source = UpstreamCostSourcePrice
	}
	return points, amount, label, source
}

func ValidateImageReferences(prompts []string, images []*multipart.FileHeader, values []string) error {
	count := len(images) + len(values)
	for _, prompt := range prompts {
		for _, match := range imageMention.FindAllStringSubmatch(prompt, -1) {
			index, err := strconv.Atoi(match[1])
			if err != nil || index < 1 || index > count {
				return fmt.Errorf("提示词引用了 %s，实际有 %d 张参考图，请重新选择", match[0], count)
			}
		}
	}
	for i, header := range images {
		file, err := header.Open()
		if err != nil {
			return fmt.Errorf("参考图 %d 无法读取，请重新上传", i+1)
		}
		err = validateReferenceHeader(i+1, file)
		file.Close()
		if err != nil {
			return err
		}
	}
	for i, value := range values {
		index := len(images) + i + 1
		value = strings.TrimSpace(value)
		// 远程引用交给原渠道解析，预检不主动访问用户提供的网址。
		if strings.HasPrefix(value, "https://") || strings.HasPrefix(value, "http://") {
			u, err := url.Parse(value)
			if err != nil || u.Hostname() == "" {
				return fmt.Errorf("参考图 %d 地址无效，请重新上传", index)
			}
			continue
		}
		// 裸 JPEG 的 base64 通常以 /9j/ 开头，不能当成站内路径。
		if strings.HasPrefix(value, "/api/files/") {
			u, err := url.ParseRequestURI(value)
			if err != nil || u.Path == "/api/files/" {
				return fmt.Errorf("参考图 %d 地址无效，请重新上传", index)
			}
			continue
		}
		encoded := value
		if strings.HasPrefix(value, "data:") {
			_, dataPart, ok := strings.Cut(value, ";base64,")
			if !ok {
				return fmt.Errorf("参考图 %d 图片头无效或已损坏，请重新上传", index)
			}
			encoded = dataPart
		}
		// 流式解码只为读取图片头，不为校验头部分配整图内存。
		if err := validateReferenceHeader(index, base64.NewDecoder(base64.StdEncoding, strings.NewReader(encoded))); err != nil {
			return err
		}
	}
	return nil
}

func validateReferenceHeader(index int, file io.Reader) error {
	var head [512]byte
	n, err := io.ReadFull(file, head[:])
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		return fmt.Errorf("参考图 %d 图片头无效或已损坏，请重新上传", index)
	}
	if n == 0 {
		return fmt.Errorf("参考图 %d 为空，请重新上传", index)
	}
	switch http.DetectContentType(head[:n]) {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
		if _, _, err := image.DecodeConfig(io.MultiReader(bytes.NewReader(head[:n]), file)); err != nil {
			return fmt.Errorf("参考图 %d 图片头无效或已损坏，请重新上传", index)
		}
	default:
		return fmt.Errorf("参考图 %d 的格式不受支持，请换成 PNG 或 JPG 后重试", index)
	}
	return nil
}

// SendImageRequest 仅在传输层尚未取得连接时重试一次。已发送的 POST 可能已经计费。
func SendImageRequest(client *http.Client, request *http.Request) (*http.Response, error) {
	var connecting, connected atomic.Bool
	trace := &httptrace.ClientTrace{
		GetConn: func(string) { connecting.Store(true) },
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	}
	started := time.Now()
	response, err := client.Do(request.WithContext(httptrace.WithClientTrace(request.Context(), trace)))
	if err == nil || !connecting.Load() || connected.Load() || request.GetBody == nil || request.Context().Err() != nil {
		return response, err
	}
	var netErr net.Error
	if !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) && !(errors.As(err, &netErr) && netErr.Timeout()) {
		return response, err
	}
	retry := *client
	retry.Timeout -= time.Since(started)
	if retry.Timeout <= 0 {
		return response, err
	}
	next := request.Clone(request.Context())
	body, bodyErr := request.GetBody()
	if bodyErr != nil {
		return nil, bodyErr
	}
	next.Body = body
	log.Printf("image connection retry before send: %s", ImageNetworkError(err))
	return retry.Do(next)
}

type CanvasImageTaskCreateInput struct {
	UserID          string
	UserDisplayName string
	Source          string
	SourceID        string
	NodeID          string
	ClientTaskID    string
	Model           string
	Size            string
	Quality         string
	Count           int
	ChannelID       string
	UserChannelID   string
	ChannelName     string
	WorkflowRef     string
	Credits         float64
	BillingName     string
	BillingPath     string
	Billing         *model.ModelChannelBilling
	CostProvider    string
	Prompt          string
	GenerationType  string
	Feature         string
	Endpoint        string
	ContentType     string
	RequestBody     string
}

// 进程启动时把上一个进程留下的在途图片/音频任务置为失败。
func FailInterruptedCanvasTasks() {
	stamp := now()
	if err := repository.FailInterruptedCanvasTasks(stamp); err != nil {
		log.Printf("fail interrupted canvas tasks failed: %v", err)
		return
	}
	resumeInterruptedDesktop(stamp)
}

// 只有成功插入任务的请求可以启动上游生成。
func CreateCanvasImageTask(input CanvasImageTaskCreateInput) (model.CanvasImageTask, bool, error) {
	current := now()
	units := float64(max(input.Count, 1))
	points, amount, label := 0.0, 0.0, ""
	source := ""
	if input.WorkflowRef == "" {
		points, amount, label, source = EstimateImageUpstreamCost(input.Billing, input.CostProvider, input.Model, input.Size, input.Quality, input.Count)
	}
	credits := normalizeCredits(input.Credits)
	if credits <= 0 && input.WorkflowRef == "" && strings.TrimSpace(input.UserChannelID) == "" {
		if cost, err := ModelCost(input.Model); err == nil {
			credits = normalizeCredits(cost * units)
		}
	}
	task := model.CanvasImageTask{
		ID:              firstVideoTaskValue(input.ClientTaskID, "canvas_image_task_"+uuid.NewString()),
		UserID:          strings.TrimSpace(input.UserID),
		UserDisplayName: strings.TrimSpace(input.UserDisplayName),
		Source:          normalizeCanvasImageTaskSource(input.Source),
		SourceID:        strings.TrimSpace(input.SourceID),
		NodeID:          strings.TrimSpace(input.NodeID),
		Model:           strings.TrimSpace(input.Model),
		ChannelID:       strings.TrimSpace(input.ChannelID),
		UserChannelID:   strings.TrimSpace(input.UserChannelID),
		ChannelName:     strings.TrimSpace(input.ChannelName),
		WorkflowRef:     input.WorkflowRef,
		Credits:         credits,
		AmountCNY:       amount,
		UpstreamBilling: label,
		UpstreamPoints:  points,
		CostSource:      source,
		Status:          "queued",
		Progress:        0,
		Prompt:          strings.TrimSpace(input.Prompt),
		GenerationType:  strings.TrimSpace(input.GenerationType),
		Feature:         strings.TrimSpace(input.Feature),
		Endpoint:        strings.TrimSpace(input.Endpoint),
		ContentType:     strings.TrimSpace(input.ContentType),
		RequestBody:     input.RequestBody,
		CreatedAt:       current,
		UpdatedAt:       current,
	}
	saved := task
	var err error
	if input.WorkflowRef != "" {
		err = ConsumeUserCredits(task.UserID, input.BillingName, task.Credits, input.BillingPath, &task)
	} else {
		saved, err = repository.SaveCanvasImageTask(task)
		if err != nil && input.ClientTaskID != "" {
			previous, found, lookupErr := GetUserCanvasImageTask(task.UserID, task.ID)
			if lookupErr != nil {
				return saved, false, lookupErr
			}
			if found && previous.WorkflowRef == "" && previous.Source == task.Source && previous.SourceID == task.SourceID &&
				previous.NodeID == task.NodeID && previous.Model == task.Model && previous.UserChannelID == task.UserChannelID &&
				previous.GenerationType == task.GenerationType && previous.Prompt == task.Prompt && previous.RequestBody == task.RequestBody {
				return previous, false, nil
			}
		}
	}
	if err == nil {
		WakeVideoTaskPoller()
	}
	return saved, err == nil, err
}

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	task, found, err := repository.GetUserCanvasImageTask(strings.TrimSpace(userID), strings.TrimSpace(id))
	if err != nil || !found {
		return task, found, err
	}
	tasks := []model.CanvasImageTask{task}
	if err = attachImageArchives(tasks); err != nil {
		log.Printf("load image archives failed: task=%s err=%v", task.ID, err)
	}
	return tasks[0], true, nil
}

// attachImageArchives 给已完成且带图的任务挂上归档记录，任务接口据此把已归档的结果换成服务端地址。
func attachImageArchives(tasks []model.CanvasImageTask) error {
	ids := make([]string, 0, len(tasks))
	for _, task := range tasks {
		if task.Status == "completed" && task.ImageURL != "" {
			ids = append(ids, task.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	jobs, err := repository.ImageArchives(ids)
	if err != nil {
		return err
	}
	for index := range tasks {
		for _, job := range jobs {
			if job.TaskID == tasks[index].ID {
				tasks[index].Archives = append(tasks[index].Archives, job)
			}
		}
	}
	return nil
}

func ListUserCanvasImageTasks(userID string, sources []string, limit int) ([]map[string]any, error) {
	tasks, err := repository.ListUserCanvasImageTasks(strings.TrimSpace(userID), normalizeCanvasImageTaskSources(sources), limit)
	if err != nil {
		return nil, err
	}
	result := make([]map[string]any, 0, len(tasks))
	for _, task := range tasks {
		result = append(result, CanvasImageTaskResponse(task))
	}
	return result, nil
}

// sanitizeAdminImageTasks 对后台查看/导出的请求返回做脱敏和可读化。
func sanitizeAdminImageTasks(tasks []model.CanvasImageTask) {
	for i := range tasks {
		tasks[i].RequestBody = formatAICallLogPayload(tasks[i].RequestBody)
		tasks[i].ResponseBody = formatAICallLogPayload(tasks[i].ResponseBody)
		tasks[i].ErrorDetail = cleanPlainLogText(tasks[i].ErrorDetail)
	}
}

func ListAdminCanvasImageTasks(q model.Query) (model.CanvasImageTaskList, error) {
	tasks, total, err := repository.ListAdminCanvasImageTasks(q)
	if err != nil {
		return model.CanvasImageTaskList{}, err
	}
	sanitizeAdminImageTasks(tasks)
	return model.CanvasImageTaskList{Items: tasks, Total: int(total)}, nil
}

// GetAdminCanvasImageTask 读取单条完整生成记录用于后台详情。
func GetAdminCanvasImageTask(id string) (model.CanvasImageTask, bool, error) {
	task, found, err := repository.GetAdminCanvasImageTask(id)
	if err != nil || !found {
		return task, found, err
	}
	tasks := []model.CanvasImageTask{task}
	sanitizeAdminImageTasks(tasks)
	return tasks[0], true, nil
}

func ExportAdminCanvasImageTasks(q model.Query) ([]model.CanvasImageTask, error) {
	if q.Page < 1 || q.PageSize < 1 || q.PageSize > model.MaxPageSize {
		return nil, safeMessageError{message: "导出分页参数无效，请刷新页面后重新导出"}
	}
	tasks, err := repository.ListAdminCanvasImageTasksForExport(q)
	if err != nil {
		return nil, err
	}
	sanitizeAdminImageTasks(tasks)
	return tasks, nil
}

func BatchUserCanvasImageTasks(userID string, ids []string) ([]map[string]any, error) {
	tasks, err := repository.BatchUserCanvasImageTasks(strings.TrimSpace(userID), ids)
	if err != nil {
		return nil, err
	}
	if err = attachImageArchives(tasks); err != nil {
		log.Printf("load image archives failed: user=%s err=%v", userID, err)
	}
	result := make([]map[string]any, 0, len(tasks))
	for _, task := range tasks {
		result = append(result, CanvasImageTaskResponse(task))
	}
	return result, nil
}

func DeleteUserCanvasImageTask(userID string, id string) error {
	return repository.DeleteUserCanvasImageTask(strings.TrimSpace(userID), strings.TrimSpace(id), now())
}

func SaveCanvasImageTask(task model.CanvasImageTask) (model.CanvasImageTask, error) {
	task.UpdatedAt = now()
	return repository.UpdateCanvasImageTask(task)
}

func CompleteCanvasImageTask(ctx context.Context, task model.CanvasImageTask) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	_, err := SaveCanvasImageTask(task)
	if err == nil && task.Status == "completed" {
		for range min(2, max(1, len(task.ImageURLs))) {
			select {
			case archiveWake <- struct{}{}:
			default:
			}
		}
	}
	return err
}

func CanvasImageTaskResponse(task model.CanvasImageTask) map[string]any {
	result := map[string]any{
		"id":             task.ID,
		"object":         "canvas.image.task",
		"source":         task.Source,
		"source_id":      task.SourceID,
		"node_id":        task.NodeID,
		"model":          task.Model,
		"channelId":      task.ChannelID,
		"userChannelId":  task.UserChannelID,
		"channelName":    task.ChannelName,
		"status":         task.Status,
		"progress":       task.Progress,
		"progressNote":   task.ProgressNote,
		"prompt":         task.Prompt,
		"generationType": task.GenerationType,
		"feature":        task.Feature,
		"created_at":     task.CreatedAt,
		"updated_at":     task.UpdatedAt,
		"started_at":     task.StartedAt,
		"completed_at":   task.CompletedAt,
		"createdAt":      task.CreatedAt,
		"updatedAt":      task.UpdatedAt,
	}
	if task.Model == DesktopLayers && task.Status == "queued" {
		result["queuePosition"] = desktopPosition(task.ID)
	}
	if task.Model == DesktopLayers && task.Status == "completed" {
		result["layerTitles"] = desktopTitles(task)
	}
	if task.ImageURL != "" {
		url, urls, sourceURLs, storageKey := archivedImageResult(task)
		result["url"] = url
		result["image_url"] = url
		if len(task.ImageURLs) > 0 {
			result["image_urls"] = urls
		}
		if len(sourceURLs) > 0 {
			result["source_urls"] = sourceURLs
		}
		result["storageKey"] = storageKey
		result["width"] = task.Width
		result["height"] = task.Height
		result["mimeType"] = task.MimeType
		result["bytes"] = task.Bytes
	}
	if task.WorkflowRef != "" {
		result["workflowRef"] = task.WorkflowRef
	}
	if task.Error != "" || task.ErrorDetail != "" {
		result["error"] = map[string]any{"message": firstVideoTaskValue(task.Error, task.ErrorDetail)}
		result["error_detail"] = task.ErrorDetail
	}
	return result
}

// archivedImageResult 把已归档的外链结果换成服务端地址：上游链接是临时的，过期后画布节点会白屏，归档副本由服务端自己保存。
// 只换 ready 的位置，pending、failed 保持原链接；原链接一并返回，画布按原链接把还指着它的节点换过来。
func archivedImageResult(task model.CanvasImageTask) (string, []string, []string, string) {
	urls, sources, storageKey := task.ImageURLs, []string(nil), task.StorageKey
	if len(urls) == 0 {
		urls = []string{task.ImageURL}
	}
	for index, url := range urls {
		if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") {
			continue
		}
		for _, job := range task.Archives {
			if job.Position != index || job.Status != "ready" || job.ObjectID == "" {
				continue
			}
			if sources == nil {
				sources = append([]string{}, urls...)
				urls = append([]string{}, urls...)
			}
			urls[index] = "/api/files/" + job.ObjectID + "/content"
			if index == 0 && storageKey == "" {
				storageKey = "server:" + job.ObjectID
			}
			break
		}
	}
	if sources == nil {
		return task.ImageURL, task.ImageURLs, nil, task.StorageKey
	}
	return urls[0], urls, sources, storageKey
}

func normalizeCanvasImageTaskSource(source string) string {
	switch strings.ToLower(strings.TrimSpace(source)) {
	case "image-workbench":
		return "image-workbench"
	case "workflow":
		return "workflow"
	case "canvas", "":
		return "canvas"
	default:
		return "canvas"
	}
}

func normalizeCanvasImageTaskSources(sources []string) []string {
	result := make([]string, 0, len(sources))
	seen := map[string]bool{}
	for _, source := range sources {
		normalized := normalizeCanvasImageTaskSource(source)
		if normalized != "" && !seen[normalized] {
			result = append(result, normalized)
			seen[normalized] = true
		}
	}
	return result
}
