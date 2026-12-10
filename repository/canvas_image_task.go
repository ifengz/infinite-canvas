package repository

import (
	"errors"
	"strings"
	"time"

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

	return task, db.Model(&model.CanvasImageTask{}).
		Where("user_id = ? AND id = ? AND status <> ?", task.UserID, task.ID, "cancelled").
		Select(
			"Status", "Progress", "ResponseBody", "Error", "ErrorDetail",
			"ImageURL", "ImageURLs", "StorageKey", "Width", "Height",
			"MimeType", "Bytes", "Credits", "AmountCNY", "UpstreamBilling", "UpstreamPoints", "CostSource", "UpdatedAt", "StartedAt", "CompletedAt",
		).
		Updates(&task).Error
}

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.First(&task, "user_id = ? AND id = ?", userID, id).Error
	if err != nil {
		return model.CanvasImageTask{}, false, nil
	}
	return task, true, nil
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
	query := db.Where("user_id = ?", userID)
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

// adminImageTaskSelect 是生成记录导出与详情用的完整字段集合。
var adminImageTaskSelect = []string{
	"id", "user_id", "user_display_name", "source", "source_id", "node_id", "model", "channel_id", "user_channel_id", "channel_name",
	"workflow_ref", "credits", "amount_cny", "upstream_billing", "upstream_points", "cost_source", "status", "progress", "prompt", "generation_type", "endpoint", "content_type",
	"request_body", "response_body", "error", "error_detail", "image_url", "image_urls", "storage_key", "width", "height",
	"mime_type", "bytes", "created_at", "updated_at", "started_at", "completed_at",
}

// adminImageTaskListSelect 是后台列表用的精简字段集合：不含请求/返回体、失败详情与图片数据。
// 图片数据常是整段 base64，直接进列表会把响应体撑到几十 MB；列表只给 has_image 标记，缩略图走独立接口。
var adminImageTaskListSelect = []string{
	"id", "user_id", "user_display_name", "source", "source_id", "node_id", "model", "channel_id", "user_channel_id", "channel_name",
	"workflow_ref", "credits", "amount_cny", "upstream_billing", "upstream_points", "cost_source", "status", "progress", "prompt", "generation_type", "endpoint", "content_type",
	"error", "storage_key", "mime_type", "bytes", "created_at", "updated_at", "started_at", "completed_at",
	"(COALESCE(image_url, '') <> '' OR COALESCE(storage_key, '') <> '') AS has_image",
}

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
	var tasks []model.CanvasImageTask
	err = tx.Select(adminImageTaskListSelect).Order("created_at DESC").Offset(q.Offset()).Limit(q.PageSize).Find(&tasks).Error
	return tasks, total, err
}

// GetAdminCanvasImageTaskImage 只读取图片相关字段，供缩略图/原图接口使用。
func GetAdminCanvasImageTaskImage(id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.Select("id", "image_url", "storage_key", "mime_type").First(&task, "id = ?", strings.TrimSpace(id)).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.CanvasImageTask{}, false, nil
		}
		return model.CanvasImageTask{}, false, err
	}
	return task, true, nil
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

// ListAdminCanvasImageTasksForExport 返回不分页的全量生成记录，用于导出。
func ListAdminCanvasImageTasksForExport(q model.Query) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	tx := applyAdminImageTaskFilters(db.Model(&model.CanvasImageTask{}), q)
	var tasks []model.CanvasImageTask
	err = tx.Select(adminImageTaskSelect).Order("created_at DESC").Find(&tasks).Error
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
	err = db.Where("user_id = ? AND id IN ?", userID, keys).Find(&tasks).Error
	return tasks, err
}

func DeleteUserCanvasImageTask(userID string, id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("user_id = ? AND id = ?", userID, strings.TrimSpace(id)).Delete(&model.CanvasImageTask{}).Error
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
