package service

import (
	"context"
	"log"
	"strings"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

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
	Endpoint        string
	ContentType     string
	RequestBody     string
}

func CreateCanvasImageTask(input CanvasImageTaskCreateInput) (model.CanvasImageTask, error) {
	current := now()
	units := float64(max(input.Count, 1))
	points, amount, label := 0.0, 0.0, ""
	source := ""
	if input.WorkflowRef == "" {
		points, amount, label = ChannelUpstreamCost(input.Billing, input.Count, 0)
		if label != "" {
			source = UpstreamCostSourceChannel
		} else if amount, label = PriceUpstreamCost(input.Model, input.CostProvider, input.Size, input.Quality, max(input.Count, 1)); label != "" {
			source = UpstreamCostSourcePrice
		}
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
	}
	if err == nil {
		WakeVideoTaskPoller()
	}
	return saved, err
}

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	return repository.GetUserCanvasImageTask(strings.TrimSpace(userID), strings.TrimSpace(id))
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
	original := task.ImageURL
	if strings.HasPrefix(original, "http://") || strings.HasPrefix(original, "https://") {
		if _, err := archiveTaskImage(ctx, &task); err != nil {
			log.Printf("image archive pending: task=%q reason=%s", task.ID, err)
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	_, err := SaveCanvasImageTask(task)
	if err != nil && task.ImageURL != original {
		log.Printf("image archive write failed: task=%q error=%T", task.ID, err)
		task.ImageURL, task.MimeType, task.Bytes = original, "", 0
		if len(task.ImageURLs) > 0 {
			task.ImageURLs[0] = original
		}
		_, err = SaveCanvasImageTask(task)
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
		"status":         task.Status,
		"progress":       task.Progress,
		"prompt":         task.Prompt,
		"generationType": task.GenerationType,
		"created_at":     task.CreatedAt,
		"updated_at":     task.UpdatedAt,
		"started_at":     task.StartedAt,
		"completed_at":   task.CompletedAt,
		"createdAt":      task.CreatedAt,
		"updatedAt":      task.UpdatedAt,
	}
	if task.ImageURL != "" {
		result["url"] = task.ImageURL
		result["image_url"] = task.ImageURL
		if len(task.ImageURLs) > 0 {
			result["image_urls"] = task.ImageURLs
		}
		result["storageKey"] = task.StorageKey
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
