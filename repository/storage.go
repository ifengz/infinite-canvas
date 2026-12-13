package repository

import (
	"github.com/tigerowo/infinite-canvas/model"
)

func StoredImage(owner, provider, digest string) (model.StorageObject, bool, error) {
	var object model.StorageObject
	db, err := DB()
	if err != nil {
		return object, false, err
	}
	result := db.Where("created_by = ? AND provider_id = ? AND sha256 = ? AND direct = ? AND deleted_at = ''", owner, provider, digest, false).Limit(1).Find(&object)
	return object, result.RowsAffected == 1, result.Error
}

func ImageArchiveUsesObject(id string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var job model.ImageArchive
	result := db.Where("object_id = ? AND status = 'ready'", id).Limit(1).Find(&job)
	return result.RowsAffected != 0, result.Error
}

// SaveStorageObject 保存存储对象记录。
func SaveStorageObject(object model.StorageObject) (model.StorageObject, error) {
	db, err := DB()
	if err != nil {
		return model.StorageObject{}, err
	}
	return object, db.Save(&object).Error
}

// GetStorageObject 根据 ID 获取存储对象。
func GetStorageObject(id string) (model.StorageObject, error) {
	db, err := DB()
	if err != nil {
		return model.StorageObject{}, err
	}
	var object model.StorageObject
	err = db.First(&object, "id = ?", id).Error
	return object, err
}

// DeleteStorageObjectRecord 删除存储对象记录（软删除）。
func DeleteStorageObjectRecord(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.StorageObject{}, "id = ?", id).Error
}
