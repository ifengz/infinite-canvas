package repository

import (
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func ListInspirations(owner string, query model.Query) (model.InspirationPage, error) {
	var result model.InspirationPage
	database, err := DB()
	if err != nil {
		return result, err
	}
	rows := database.Model(&model.Inspiration{}).Where("digest IS NOT NULL AND deleting = ?", false)
	if query.Type == "team" {
		rows = rows.Where("shared = ?", true)
	} else {
		rows = rows.Where("owner_id = ?", owner)
	}
	if err := rows.Count(&result.Total).Error; err != nil {
		return result, err
	}
	err = rows.Order("created DESC, id DESC").Offset((query.Page - 1) * query.PageSize).Limit(query.PageSize).Find(&result.Items).Error
	return result, err
}

func FindInspiration(owner, digest string) (model.Inspiration, error) {
	var item model.Inspiration
	database, err := DB()
	if err != nil {
		return item, err
	}
	err = database.Where("owner_id = ? AND digest = ?", owner, digest).Limit(1).Find(&item).Error
	return item, err
}

func CreateInspiration(item model.Inspiration) (bool, error) {
	database, err := DB()
	if err != nil {
		return false, err
	}
	result := database.Clauses(clause.OnConflict{DoNothing: true}).Create(&item)
	return result.RowsAffected == 1, result.Error
}

func GetInspiration(owner, id string, allowShared bool) (model.Inspiration, error) {
	var item model.Inspiration
	database, err := DB()
	if err != nil {
		return item, err
	}
	rows := database.Where("id = ?", id)
	if allowShared {
		rows = rows.Where("deleting = ?", false).Where("owner_id = ? OR (digest IS NOT NULL AND shared = ?)", owner, true)
	} else {
		rows = rows.Where("owner_id = ?", owner)
	}
	err = rows.First(&item).Error
	return item, err
}

func SetInspirationShared(owner, id string, shared bool) error {
	database, err := DB()
	if err != nil {
		return err
	}
	result := database.Model(&model.Inspiration{}).Where("id = ? AND owner_id = ? AND digest IS NOT NULL AND deleting = ?", id, owner, false).Update("shared", shared)
	if result.Error == nil && result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return result.Error
}

func MarkInspirationDeleting(owner, id string) error {
	database, err := DB()
	if err != nil {
		return err
	}
	return database.Model(&model.Inspiration{}).Where("id = ? AND owner_id = ?", id, owner).Updates(map[string]any{"deleting": true, "shared": false}).Error
}

func DeleteInspiration(owner, id string) error {
	database, err := DB()
	if err != nil {
		return err
	}
	return database.Delete(&model.Inspiration{}, "id = ? AND owner_id = ?", id, owner).Error
}
