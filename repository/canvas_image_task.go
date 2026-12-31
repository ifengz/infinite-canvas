package repository

import (
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func SaveCanvasImageTask(task model.CanvasImageTask) (model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return task, err
	}
	return task, db.Create(&task).Error
}

func UpdateCanvasImageTask(task model.CanvasImageTask) (model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return task, err
	}

	return task, db.Transaction(func(tx *gorm.DB) error {
		update := tx.Model(&model.CanvasImageTask{}).
			Where("user_id = ? AND id = ? AND status NOT IN ?", task.UserID, task.ID, []string{"cancelled", "completed"}).
			Select(
				"Status", "Progress", "ProgressNote", "ChannelID", "ChannelName", "Endpoint", "ContentType", "ResponseBody", "Error", "ErrorDetail",
				"ImageURL", "ImageURLs", "StorageKey", "Width", "Height",
				"MimeType", "Bytes", "Credits", "AmountCNY", "UpstreamBilling", "UpstreamPoints", "CostSource", "UpdatedAt", "StartedAt", "CompletedAt",
			).
			Updates(&task)
		if update.Error != nil || update.RowsAffected == 0 {
			return update.Error
		}
		return enqueueImageArchives(tx, task)
	})
}

func enqueueImageArchives(tx *gorm.DB, task model.CanvasImageTask) error {
	// Gemini 的内嵌图只经鉴权任务接口读取，不发布到公共文件路径。
	if task.Status != "completed" || task.Model == model.DesktopLayers {
		return nil
	}
	jobs := make([]model.ImageArchive, max(1, len(task.ImageURLs)))
	for position := range jobs {
		jobs[position] = model.ImageArchive{TaskID: task.ID, Position: position, Status: "pending", NextAt: time.Now().UnixMilli()}
	}
	return tx.Create(&jobs).Error
}

func ImageArchiveOwner(taskID string) (model.AuthUser, error) {
	var owner model.AuthUser
	db, err := DB()
	if err != nil {
		return owner, err
	}
	err = db.Model(&model.User{}).Select("users.id, users.role").
		Joins("JOIN canvas_image_tasks ON canvas_image_tasks.user_id = users.id").
		Where("canvas_image_tasks.id = ? AND canvas_image_tasks.status = 'completed'", taskID).Take(&owner).Error
	return owner, err
}

// 等待 WebDAV 的任务已有可读的内嵌原图，启用同步后才需要重新领取。
const ArchiveWaitingForWebDAV = "原图已保存在任务中，等待启用 WebDAV"

func ResumeImageArchives(enabled bool) error {
	db, err := DB()
	if err != nil {
		return err
	}
	jobs := db.Model(&model.ImageArchive{})
	if enabled {
		jobs = jobs.Where("status = ? AND error = ?", "pending", ArchiveWaitingForWebDAV)
	} else {
		// 只恢复因关闭同步而失败的内嵌图，外链和其他错误沿用原重试规则。
		jobs = jobs.Where("status IN ? AND error LIKE ?", []string{"pending", "failed"}, "全局 WebDAV 同步未启用%").
			Where("EXISTS (SELECT 1 FROM canvas_image_tasks WHERE id = image_archives.task_id AND status = 'completed' AND image_url LIKE 'data:image/%')")
	}
	return jobs.Updates(map[string]any{"status": "pending", "next_at": time.Now().UnixMilli(), "error": ""}).Error
}

// RequeueFailedImageArchive 每次只补一个五次失败的结果。条件更新避免多个 worker 重复入队。
func RequeueFailedImageArchive() error {
	db, err := DB()
	if err != nil {
		return err
	}
	var job model.ImageArchive
	now := time.Now().UnixMilli()
	result := db.Where("status = 'failed' AND attempts = 5 AND next_at <= ?", now).
		Where("EXISTS (SELECT 1 FROM canvas_image_tasks WHERE canvas_image_tasks.id = image_archives.task_id AND canvas_image_tasks.status = 'completed' AND " + visibleImageTask + ")").
		Order("next_at, task_id, position").Limit(1).Find(&job)
	if result.Error != nil || result.RowsAffected == 0 {
		return result.Error
	}
	return db.Model(&model.ImageArchive{}).
		Where("task_id = ? AND position = ? AND status = 'failed' AND attempts = 5 AND next_at = ?", job.TaskID, job.Position, job.NextAt).
		Updates(map[string]any{"status": "pending", "next_at": now}).Error
}

func ClaimImageArchive() (model.ImageArchive, bool, error) {
	var job model.ImageArchive
	db, err := DB()
	if err != nil {
		return job, false, err
	}
	now := time.Now()
	result := db.Where("status = ? AND next_at <= ?", "pending", now.UnixMilli()).Order("next_at, task_id, position").Limit(1).Find(&job)
	if result.Error != nil || result.RowsAffected == 0 {
		return job, false, result.Error
	}
	lease := now.Add(15 * time.Minute).UnixMilli()
	result = archiveLease(db, job).Update("next_at", lease)
	if result.Error == nil && result.RowsAffected == 0 {
		return model.ImageArchive{}, false, gorm.ErrRecordNotFound
	}
	job.NextAt = lease
	return job, result.RowsAffected == 1, result.Error
}

func archiveLease(db *gorm.DB, job model.ImageArchive) *gorm.DB {
	return db.Model(&model.ImageArchive{}).Where("task_id = ? AND position = ? AND status = 'pending' AND next_at = ?", job.TaskID, job.Position, job.NextAt)
}

func FinishImageArchive(job model.ImageArchive, next int64) error {
	db, err := DB()
	if err != nil {
		return err
	}
	result := archiveLease(db, job).Updates(map[string]any{"status": job.Status, "object_id": job.ObjectID, "next_at": next, "attempts": job.Attempts, "error": job.Error})
	if result.Error == nil && result.RowsAffected == 0 {
		return errors.New("归档租约已失效")
	}
	return result.Error
}

func ImageArchives(ids []string) ([]model.ImageArchive, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var jobs []model.ImageArchive
	err = db.Where("task_id IN ?", ids).Order("position").Find(&jobs).Error
	return jobs, err
}

const visibleImageTask = "NOT EXISTS (SELECT 1 FROM image_generation_logs WHERE user_id = canvas_image_tasks.user_id AND task_id = canvas_image_tasks.id AND deleted_at <> '')"

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.Where(visibleImageTask).First(&task, "user_id = ? AND id = ?", userID, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.CanvasImageTask{}, false, nil
	}
	return task, err == nil, err
}

func ListUserCanvasImageTasks(userID string, sources []string, limit int) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	var tasks []model.CanvasImageTask
	query := db.Where("user_id = ?", userID).Where(visibleImageTask)
	if len(sources) > 0 {
		query = query.Where("source IN ?", sources)
	}
	err = query.
		Where("status IN ?", []string{"queued", "processing", "running", "in_progress"}).
		Order("created_at DESC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

// adminImageTaskListSelect 是后台列表用的字段集合：不含请求/返回体、失败详情与图片数据。
// 图片数据常是整段 base64，直接进列表会把响应体撑到几十 MB；列表只给 has_image 标记，缩略图走独立接口。
var adminImageTaskListSelect = []string{
	"id", "user_id", "user_display_name", "source", "source_id", "node_id", "model", "channel_id", "user_channel_id", "channel_name",
	"workflow_ref", "credits", "amount_cny", "upstream_billing", "upstream_points", "cost_source", "status", "progress", "progress_note", "prompt", "generation_type", "feature", "endpoint", "content_type",
	"error", "storage_key", "mime_type", "bytes", "created_at", "updated_at", "started_at", "completed_at",
	"(COALESCE(image_url, '') <> '' OR COALESCE(storage_key, '') <> '') AS has_image",
}

// adminImageTaskSelect 在列表字段之外补上详情与导出需要的失败详情、请求/返回体和图片数据。
var adminImageTaskSelect = append(append([]string{}, adminImageTaskListSelect...),
	"error_detail", "request_body", "response_body", "image_url", "image_urls", "width", "height")

// applyAdminImageTaskFilters 应用后台生成记录的关键词、日期与时间范围筛选。
func applyAdminImageTaskFilters(tx *gorm.DB, q model.Query) *gorm.DB {
	if keyword := strings.TrimSpace(q.Keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where("prompt LIKE ? OR user_display_name LIKE ? OR model LIKE ? OR channel_name LIKE ? OR id LIKE ?", like, like, like, like, like)
	}
	if date := strings.TrimSpace(q.Date); date != "" {
		// 用范围查询替代 LIKE 前缀，命中 created_at 索引。
		if start, err := time.Parse("2006-01-02", date); err == nil {
			tx = tx.Where("created_at >= ? AND created_at < ?", start.Format("2006-01-02")+"T00:00:00", start.AddDate(0, 0, 1).Format("2006-01-02")+"T00:00:00")
		} else {
			tx = tx.Where("created_at LIKE ?", date+"%")
		}
	}
	if from := strings.TrimSpace(q.From); from != "" {
		tx = tx.Where("created_at >= ?", from+"T00:00:00")
	}
	if to := strings.TrimSpace(q.To); to != "" {
		if end, err := time.Parse("2006-01-02", to); err == nil {
			tx = tx.Where("created_at < ?", end.AddDate(0, 0, 1).Format("2006-01-02")+"T00:00:00")
		}
	}
	return tx
}

func ListAdminCanvasImageTasks(q model.Query) ([]model.CanvasImageTask, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := applyAdminImageTaskFilters(db.Model(&model.CanvasImageTask{}), q)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if int64(q.Page-1) > total/int64(q.PageSize) {
		return []model.CanvasImageTask{}, total, nil
	}
	var tasks []model.CanvasImageTask
	// 外链图（http/https）把原地址带回前端，让浏览器直连（可用缓存、不依赖服务器出网）；
	// base64 内联图仍返回空，由缩略图接口在服务端缩放，避免整段 base64 进列表。
	listSelect := append(append([]string{}, adminImageTaskListSelect...), "(CASE WHEN image_url LIKE 'http%' THEN image_url ELSE '' END) AS image_url")
	// 先分页再访问 image_url，避免排序时读取整表的内联图片。
	const order = "created_at DESC, id DESC"
	if db.Dialector.Name() == "sqlite" {
		// SQLite 对双列排序可能选择全表扫描，显式按已有时间索引定位当页。
		tx = tx.Table("canvas_image_tasks INDEXED BY idx_canvas_image_tasks_created_at")
	}
	page := tx.Select("id AS page_id").Order(order).Offset(q.Offset()).Limit(q.PageSize)
	err = db.Model(&model.CanvasImageTask{}).Joins("JOIN (?) AS page ON page.page_id = canvas_image_tasks.id", page).
		Select(listSelect).Order(order).Find(&tasks).Error
	if err == nil && len(tasks) > 0 {
		ids := make([]string, len(tasks))
		byID := make(map[string]*model.CanvasImageTask, len(tasks))
		for index := range tasks {
			ids[index] = tasks[index].ID
			byID[ids[index]] = &tasks[index]
		}
		jobs, loadErr := ImageArchives(ids)
		if loadErr != nil {
			return nil, 0, loadErr
		}
		for _, job := range jobs {
			task := byID[job.TaskID]
			task.Archives = append(task.Archives, job)
		}
	}
	return tasks, total, err
}

// GetAdminCanvasImageTaskImage 只读取图片相关字段，供缩略图/原图接口使用。
func GetAdminCanvasImageTaskImage(id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.Select("id", "user_id", "source", "source_id", "node_id", "status", "image_url", "storage_key", "mime_type", "image_urls").First(&task, "id = ?", strings.TrimSpace(id)).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.CanvasImageTask{}, false, nil
		}
		return model.CanvasImageTask{}, false, err
	}
	return task, true, nil
}

func ImageResultPayloads(userID, taskID string) ([]string, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var payloads []string
	err = db.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND task_id = ? AND deleted_at = ''", userID, taskID).
		Order("updated_at DESC, id DESC").Pluck("payload_json", &payloads).Error
	return payloads, err
}

func ArchiveCanvasImageTask(task model.CanvasImageTask, original string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Model(&model.CanvasImageTask{}).
		Where("id = ? AND status = 'completed' AND image_url = ? AND COALESCE(storage_key, '') = ''", task.ID, original).
		Where("NOT EXISTS (SELECT 1 FROM image_archives WHERE task_id = ?)", task.ID).
		Select("ImageURL", "ImageURLs", "MimeType", "Bytes").UpdateColumns(task).Error
}

// GetAdminCanvasImageTask 按需读取单条完整记录（含请求/返回体），供后台详情弹窗使用。
func GetAdminCanvasImageTask(id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.Select(adminImageTaskSelect).First(&task, "id = ?", strings.TrimSpace(id)).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.CanvasImageTask{}, false, nil
		}
		return model.CanvasImageTask{}, false, err
	}
	return task, true, nil
}

func ListAdminCanvasImageTasksForExport(q model.Query) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	tx := applyAdminImageTaskFilters(db.Model(&model.CanvasImageTask{}), q)
	var tasks []model.CanvasImageTask
	q.Normalize()
	fields := append(append([]string{}, adminImageTaskListSelect...), "error_detail", "request_body", "response_body", "width", "height",
		"(CASE WHEN image_url LIKE 'http%' THEN image_url ELSE '' END) AS image_url")
	err = tx.Select(fields).Order("created_at DESC, id DESC").Offset(q.Offset()).Limit(q.PageSize).Find(&tasks).Error
	return tasks, err
}

func BatchUserCanvasImageTasks(userID string, ids []string) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	keys := uniqueTrimmedValues(ids...)
	if len(keys) == 0 {
		return []model.CanvasImageTask{}, nil
	}
	var tasks []model.CanvasImageTask
	err = db.Where("user_id = ? AND id IN ?", userID, keys).Where(visibleImageTask).Find(&tasks).Error
	return tasks, err
}

func DeleteUserCanvasImageTask(userID, id, deletedAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	tasks := db.Model(&model.CanvasImageTask{}).Where("user_id = ? AND id = ?", userID, strings.TrimSpace(id))
	return hideGenerationTask(tasks, &model.ImageGenerationLog{}, userID, deletedAt)
}

func HasActiveCanvasImageTasks() (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var task model.CanvasImageTask
	query := db.Model(&model.CanvasImageTask{}).Select("id").
		Where("status IN ?", []string{"queued", "processing", "running", "in_progress"}).
		Limit(1).
		Find(&task)
	return query.RowsAffected > 0, query.Error
}

// FailInterruptedCanvasTasks 把在途的图片/音频任务置为失败：这些任务只在进程内的 goroutine 里推进，
// 重启后没人再管，会永远显示生成中，视频轮询器也因它们永不休眠。工作流任务由轮询器续上，不动。
func FailInterruptedCanvasTasks(now string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	interrupted := func(tx *gorm.DB) *gorm.DB {
		return tx.Where("status IN ?", []string{"queued", "processing", "running", "in_progress"}).
			Where("workflow_ref = '' OR workflow_ref IS NULL")
	}
	updates := map[string]any{"status": "failed", "error": "服务重启，任务中断", "completed_at": now, "updated_at": now}
	if err := db.Model(&model.CanvasAudioTask{}).Scopes(interrupted).Updates(updates).Error; err != nil {
		return err
	}
	var tasks []model.CanvasImageTask
	if err := db.Scopes(interrupted).Select("id", "user_id", "model").Find(&tasks).Error; err != nil {
		return err
	}
	updates["credits"] = 0
	for _, task := range tasks {
		if err := db.Transaction(func(tx *gorm.DB) error {
			claim := tx.Model(&task).Scopes(interrupted).Updates(updates)
			if claim.Error != nil || claim.RowsAffected == 0 {
				return claim.Error
			}
			// 排队时的报价可能还没扣款，上游失败也可能已退款。只退这笔任务的净扣款。
			var amount float64
			err := tx.Model(&model.CreditLog{}).Select("ROUND(-COALESCE(SUM(amount), 0), 2)").
				Where("user_id = ? AND related_id = ? AND type IN ?", task.UserID, task.ID, []model.CreditLogType{model.CreditLogTypeAIConsume, model.CreditLogTypeAIRefund}).
				Scan(&amount).Error
			if err != nil || amount <= 0 {
				return err
			}
			return refundWithLog(tx, model.CreditLog{
				ID: "credit-" + uuid.NewString(), UserID: task.UserID, RelatedID: task.ID,
				Type: model.CreditLogTypeAIRefund, Amount: amount, CreatedAt: now,
				Remark: "服务重启，图片任务中断返还 " + task.Model,
			})
		}); err != nil {
			return err
		}
	}
	return nil
}

func DeleteFinishedCanvasImageTasksBefore(before string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("completed_at <> ? AND completed_at < ?", "", before).
		Where("status IN ?", []string{"completed", "failed", "cancelled"}).
		Delete(&model.CanvasImageTask{}).Error
}

func uniqueTrimmedValues(values ...string) []string {
	result := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && !seen[value] {
			result = append(result, value)
			seen[value] = true
		}
	}
	return result
}
