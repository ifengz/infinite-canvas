package repository

import (
	"errors"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func IsDesktopTask(id string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var count int64
	err = db.Model(&model.CanvasImageTask{}).Where("id = ? AND model = ?", id, model.DesktopLayers).Count(&count).Error
	return count > 0, err
}

func DesktopTasks(q model.Query) (model.CanvasImageTaskList, []model.CanvasImageTask, error) {
	var list model.CanvasImageTaskList
	var today []model.CanvasImageTask
	db, err := DB()
	if err != nil {
		return list, nil, err
	}
	tasks := db.Model(&model.CanvasImageTask{}).Where("model = ?", model.DesktopLayers).Where(visibleImageTask)
	if err = tasks.Session(&gorm.Session{}).Select("status,started_at,completed_at").Where("completed_at >= ?", time.Now().Format("2006-01-02")).Find(&today).Error; err != nil {
		return list, nil, err
	}
	if q.Keyword != "" {
		tasks = tasks.Where("user_display_name LIKE ? OR id = ? OR user_id = ? OR user_id IN (SELECT id FROM users WHERE username LIKE ?)", "%"+q.Keyword+"%", q.Keyword, q.Keyword, "%"+q.Keyword+"%")
	}
	if q.Type != "" {
		tasks = tasks.Where("status = ?", q.Type)
	}
	if q.Date != "" {
		tasks = tasks.Where("created_at LIKE ?", q.Date+"%")
	}
	var total int64
	if err = tasks.Count(&total).Error; err != nil {
		return list, nil, err
	}
	list.Total = int(total)
	q.Normalize()
	// 只查列表用到的字段，配合 idx_canvas_image_tasks_model_list 覆盖索引，避免跨 image_urls 大字段溢出页读取时间列。
	err = tasks.Select("id", "user_id", "user_display_name", "status", "progress", "progress_note", "error", "created_at", "updated_at", "started_at", "completed_at").Order("CASE WHEN status = 'processing' THEN 0 WHEN status = 'queued' THEN 1 ELSE 2 END, CASE WHEN status = 'queued' THEN created_at END, created_at DESC, id").Limit(q.PageSize).Offset(q.Offset()).Find(&list.Items).Error
	return list, today, err
}

// 只取本次启动刚刚中断的任务，历史失败记录留给用户手动处理。
func InterruptedDesktopTasks(stamp string) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var tasks []model.CanvasImageTask
	err = db.Where("model = ? AND status = ? AND completed_at = ? AND error = ?", model.DesktopLayers, "failed", stamp, "服务重启，任务中断").Order("created_at").Find(&tasks).Error
	return tasks, err
}

func RetryDesktopTask(task model.CanvasImageTask) error {
	db, err := DB()
	if err != nil {
		return err
	}
	result := db.Model(&model.CanvasImageTask{}).Where("id = ? AND user_id = ? AND model = ? AND status = ?", task.ID, task.UserID, model.DesktopLayers, "failed").Select("Status", "Error", "Progress", "ProgressNote", "StartedAt", "CreatedAt", "UpdatedAt", "CompletedAt", "ResponseBody").Updates(&task)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("任务已变化，请刷新")
	}
	return nil
}
