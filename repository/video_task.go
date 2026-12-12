package repository

import (
	"errors"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func SaveFailedTranslatedVideoTask(task model.VideoTask, refundLog model.CreditLog) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		updated := tx.Model(&model.VideoTask{}).Where("id = ? AND status NOT IN ?", task.ID, []string{"completed", "failed", "cancelled", "canceled"}).Select("*").Omit("RequestBody", "ResponseBody", "WorkflowRef").Updates(&task)
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected == 0 || refundLog.Amount <= 0 {
			return nil
		}
		user, found, err := refundUserCredits(tx, task.UserID, refundLog.Amount, refundLog.CreatedAt)
		if err != nil {
			return err
		}
		if !found {
			return gorm.ErrRecordNotFound
		}
		refundLog.Balance = user.Credits
		return tx.Create(&refundLog).Error
	})
}

func SaveVideoTask(task model.VideoTask) (model.VideoTask, error) {
	db, err := DB()
	if err != nil {
		return task, err
	}
	if err := db.Clauses(clause.OnConflict{DoNothing: true}).Create(&task).Error; err != nil {
		return task, err
	}
	update := db.Model(&model.VideoTask{}).Where("user_id = ? AND id = ? AND status <> ?", task.UserID, task.ID, "cancelled").Select("*").Updates(&task)
	if update.Error == nil && update.RowsAffected == 0 {
		update = db.First(&task, "user_id = ? AND id = ?", task.UserID, task.ID)
	}
	return task, update.Error
}

func UpdateVideoTask(task model.VideoTask) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Model(&model.VideoTask{}).
		Where("id = ? AND status <> ?", task.ID, "cancelled").
		Select(
			"UpstreamTaskID", "Status", "Progress", "Seconds", "Size",
			"VideoURL", "Error", "ErrorDetail",
			"AmountCNY", "UpstreamPoints", "UpstreamBilling", "CostSource",
			"ParameterTranslationSnapshot", "LastResponse",
			"UpdatedAt", "LastPolledAt", "CompletedAt",
		).
		Updates(&task).Error
}

func GetVideoTask(id string) (model.VideoTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.VideoTask{}, false, err
	}
	var task model.VideoTask
	err = db.First(&task, "id = ?", id).Error
	if err != nil {
		return model.VideoTask{}, false, nil
	}
	return task, true, nil
}

const visibleVideoTask = "NOT EXISTS (SELECT 1 FROM video_generation_logs WHERE user_id = video_tasks.user_id AND task_id = video_tasks.id AND deleted_at <> '')"

func GetUserVideoTask(userID string, id string) (model.VideoTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.VideoTask{}, false, err
	}
	var task model.VideoTask
	err = db.Where(visibleVideoTask).First(&task, "user_id = ? AND (id = ? OR upstream_task_id = ? OR upstream_video_id = ?)", userID, id, id, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.VideoTask{}, false, nil
	}
	return task, err == nil, err
}

func ListUserVideoTasks(userID string, source string, limit int) ([]model.VideoTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	var tasks []model.VideoTask
	query := db.Where("user_id = ?", userID).Where(visibleVideoTask)
	if source != "" {
		if source == "video-workbench" {
			query = query.Where("(source = ? OR source = '' OR source IS NULL)", source)
		} else {
			query = query.Where("source = ?", source)
		}
	}
	err = query.
		Where("status IN ?", []string{"queued", "in_progress", "processing", "running"}).
		Order("created_at DESC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

func DeleteUserVideoTask(userID, id, deletedAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	tasks := db.Model(&model.VideoTask{}).Where("user_id = ? AND (id = ? OR upstream_task_id = ? OR upstream_video_id = ?)", userID, id, id, id)
	return hideGenerationTask(tasks, &model.VideoGenerationLog{}, userID, deletedAt)
}

func ListDueVideoTasks(limit int) ([]model.VideoTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	var tasks []model.VideoTask
	err = db.Omit("RequestBody", "ResponseBody", "WorkflowRef").Where("status IN ?", []string{"queued", "in_progress", "processing", "running", "unknown"}).Where("(workflow_ref = '' OR workflow_ref IS NULL)").
		Order("created_at ASC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

// adminVideoTaskSelect 是后台视频生成记录列表/导出共用的字段集合。
var adminVideoTaskSelect = []string{
	"id", "user_id", "user_display_name", "model", "channel_id", "user_channel_id", "channel_name", "workflow_ref",
	"source", "source_id", "upstream_task_id", "upstream_video_id", "status", "progress", "seconds", "size",
	"video_url", "error", "error_detail", "request_body", "response_body", "credits", "amount_cny", "upstream_billing", "upstream_points", "cost_source",
	"created_at", "updated_at", "started_at", "completed_at",
}

func applyAdminVideoTaskFilters(tx *gorm.DB, q model.Query) *gorm.DB {
	if keyword := strings.TrimSpace(q.Keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where("user_display_name LIKE ? OR model LIKE ? OR channel_name LIKE ? OR id LIKE ? OR source_id LIKE ?", like, like, like, like, like)
	}
	if date := strings.TrimSpace(q.Date); date != "" {
		tx = tx.Where("created_at LIKE ?", date+"%")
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

func ListAdminVideoTasks(q model.Query) ([]model.VideoTask, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := applyAdminVideoTaskFilters(db.Model(&model.VideoTask{}), q)
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var tasks []model.VideoTask
	err = tx.Select(adminVideoTaskSelect).Order("created_at DESC, id DESC").Offset(q.Offset()).Limit(q.PageSize).Find(&tasks).Error
	return tasks, total, err
}

func ListAdminVideoTasksForExport(q model.Query) ([]model.VideoTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	tx := applyAdminVideoTaskFilters(db.Model(&model.VideoTask{}), q)
	var tasks []model.VideoTask
	q.Normalize()
	err = tx.Select(adminVideoTaskSelect).Order("created_at DESC, id DESC").Offset(q.Offset()).Limit(q.PageSize).Find(&tasks).Error
	return tasks, err
}
