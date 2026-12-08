package repository

import (
	"errors"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

// SaveCanvasSnapshot 写入一条画布历史快照。
func SaveCanvasSnapshot(snapshot model.CanvasProjectSnapshot) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Create(&snapshot).Error
}

// LastCanvasSnapshot 取某画布最近一条快照的摘要，不加载正文。
func LastCanvasSnapshot(userID string, projectID string) (model.CanvasProjectSnapshot, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasProjectSnapshot{}, false, err
	}
	var item model.CanvasProjectSnapshot
	err = db.Select("id", "user_id", "project_id", "hash", "bytes", "nodes", "created_at").
		Where("user_id = ? AND project_id = ?", userID, projectID).
		Order("created_at DESC").
		Limit(1).
		Take(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.CanvasProjectSnapshot{}, false, nil
	}
	if err != nil {
		return model.CanvasProjectSnapshot{}, false, err
	}
	return item, true, nil
}

// ListCanvasSnapshots 按时间倒序列出快照摘要。
func ListCanvasSnapshots(userID string, projectID string, limit int) ([]model.CanvasProjectSnapshot, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	items := make([]model.CanvasProjectSnapshot, 0, limit)
	err = db.Select("id", "user_id", "project_id", "hash", "bytes", "nodes", "created_at").
		Where("user_id = ? AND project_id = ?", userID, projectID).
		Order("created_at DESC").
		Limit(limit).
		Find(&items).Error
	return items, err
}

// GetCanvasSnapshot 读取单条快照正文。
func GetCanvasSnapshot(userID string, projectID string, id string) (model.CanvasProjectSnapshot, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasProjectSnapshot{}, false, err
	}
	var item model.CanvasProjectSnapshot
	err = db.Where("id = ? AND user_id = ? AND project_id = ?", id, userID, projectID).Take(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.CanvasProjectSnapshot{}, false, nil
	}
	if err != nil {
		return model.CanvasProjectSnapshot{}, false, err
	}
	return item, true, nil
}

// TrimCanvasSnapshots 只保留最近 keep 条快照。
func TrimCanvasSnapshots(userID string, projectID string, keep int) error {
	db, err := DB()
	if err != nil {
		return err
	}
	var ids []string
	if err := db.Model(&model.CanvasProjectSnapshot{}).
		Where("user_id = ? AND project_id = ?", userID, projectID).
		Order("created_at DESC").
		Offset(keep).
		Pluck("id", &ids).Error; err != nil || len(ids) == 0 {
		return err
	}
	return db.Where("id IN ?", ids).Delete(&model.CanvasProjectSnapshot{}).Error
}
