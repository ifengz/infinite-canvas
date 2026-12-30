package repository

import (
	"encoding/json"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// GetSettings 返回 public 和 private 两行配置。
func GetSettings() (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return model.Settings{}, err
	}
	return readSettings(db)
}

func readSettings(db *gorm.DB) (model.Settings, error) {
	var items []model.Setting
	if err := db.Find(&items).Error; err != nil {
		return model.Settings{}, err
	}
	result := model.Settings{}
	for _, item := range items {
		if item.Key == model.SettingKeyPrivate {
			if err := json.Unmarshal(item.Value, &result.Private); err != nil {
				return model.Settings{}, err
			}
		} else if item.Key == model.SettingKeyPublic {
			if err := json.Unmarshal(item.Value, &result.Public); err != nil {
				return model.Settings{}, err
			}
		}
	}
	return result, nil
}

func UpdatePrivateSetting(now string, update func(*model.PrivateSetting) (bool, error)) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var row model.Setting
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&row, map[string]any{"key": model.SettingKeyPrivate}).Error; err != nil {
			return err
		}
		var setting model.PrivateSetting
		if err := json.Unmarshal(row.Value, &setting); err != nil {
			return err
		}
		changed, err := update(&setting)
		if err != nil || !changed {
			return err
		}
		row.Value, err = json.Marshal(setting)
		if err != nil {
			return err
		}
		row.UpdatedAt = now
		return tx.Select("Value", "UpdatedAt").Save(&row).Error
	})
}

// UpdateSettings 在同一事务中锁定配置、校验编辑版本并写回。
func UpdateSettings(now string, update func(model.Settings) (model.Settings, error)) (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return model.Settings{}, err
	}
	var result model.Settings
	err = db.Transaction(func(tx *gorm.DB) error {
		current, err := readSettings(tx.Clauses(clause.Locking{Strength: "UPDATE"}))
		if err != nil {
			return err
		}
		result, err = update(current)
		if err != nil {
			return err
		}
		return writeSettings(tx, result, now)
	})
	return result, err
}

// SaveSettings 保存 public 和 private 两行配置。
func SaveSettings(settings model.Settings, now string) (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return settings, err
	}
	return settings, writeSettings(db, settings, now)
}

func writeSettings(db *gorm.DB, settings model.Settings, now string) error {
	publicValue, err := json.Marshal(settings.Public)
	if err != nil {
		return err
	}
	privateValue, err := json.Marshal(settings.Private)
	if err != nil {
		return err
	}
	items := []model.Setting{
		{Key: model.SettingKeyPublic, Value: publicValue, CreatedAt: now, UpdatedAt: now},
		{Key: model.SettingKeyPrivate, Value: privateValue, CreatedAt: now, UpdatedAt: now},
	}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&items).Error
}
