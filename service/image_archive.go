package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/maphash"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"gorm.io/gorm"
)

var imageLocks [1024]sync.Mutex
var imageSeed = maphash.MakeSeed()
var spoolLock sync.Mutex

func lockImageContent(digest string) func() {
	lock := &imageLocks[maphash.String(imageSeed, digest)%uint64(len(imageLocks))]
	lock.Lock()
	return lock.Unlock
}

func StartImageArchives(ctx context.Context) func() {
	var workers sync.WaitGroup
	for range 2 {
		workers.Go(func() {
			for ctx.Err() == nil {
				job, found, err := repository.ClaimImageArchive()
				if errors.Is(err, gorm.ErrRecordNotFound) {
					continue
				}
				if err != nil {
					log.Printf("image archive claim failed: %T", err)
				} else if found {
					processImageArchive(job)
					continue
				}
				select {
				case <-ctx.Done():
					return
				case <-time.After(time.Second):
				}
			}
		})
	}
	return workers.Wait
}

func archivePath(job model.ImageArchive) string {
	return filepath.Join("data", "image-archive", sha256Hex([]byte(fmt.Sprintf("%d:%s", job.Position, job.TaskID))))
}

func stageArchive(name string, data []byte) error {
	spoolLock.Lock()
	defer spoolLock.Unlock()
	if _, err := os.Stat(name); err == nil {
		return nil
	}
	dir := filepath.Dir(name)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) >= 16 {
		return errors.New("临时空间不足")
	}
	temp := name + ".part"
	defer os.Remove(temp)
	if err := os.WriteFile(temp, data, 0600); err != nil {
		return err
	}
	return os.Rename(temp, name)
}

func archiveSource(job model.ImageArchive) ([]byte, error) {
	if file, err := os.Open(archivePath(job)); err == nil {
		defer file.Close()
		return validatedImage(file)
	} else if !os.IsNotExist(err) {
		return nil, errors.New("临时文件不可读")
	}
	task, found, err := repository.GetAdminCanvasImageTaskImage(job.TaskID)
	if err != nil || !found || task.Status != "completed" {
		return nil, errors.New("生成结果不可读")
	}
	source := task.ImageURL
	if job.Position != 0 {
		if job.Position >= len(task.ImageURLs) {
			return nil, errors.New("缺少生成结果")
		}
		source = task.ImageURLs[job.Position]
	}
	return fetchImageSource(source)
}

func processImageArchive(job model.ImageArchive) {
	job.Attempts++
	data, err := archiveSource(job)
	if err == nil {
		digest := sha256Hex(data)
		defer lockImageContent(digest)()
		job.ObjectID, err = persistImage(job.TaskID, digest, data)
	}
	var next int64
	job.Status, job.Error = "ready", ""
	if err != nil {
		job.Status, job.Error = "failed", err.Error()
		delays := [...]time.Duration{5 * time.Second, 30 * time.Second, 2 * time.Minute, 10 * time.Minute}
		if job.Attempts <= len(delays) {
			job.Status = "pending"
			next = time.Now().Add(delays[job.Attempts-1]).UnixMilli()
			if len(data) > 0 && stageArchive(archivePath(job), data) != nil {
				job.Error += "；临时盘已满或不可写"
			}
		}
		log.Printf("image archive %s task=%q position=%d attempt=%d reason=%s", job.Status, job.TaskID, job.Position, job.Attempts, job.Error)
	}
	if err := repository.FinishImageArchive(job, next); err != nil {
		log.Printf("image archive finish failed: task=%q error=%T", job.TaskID, err)
	} else if job.Status != "pending" {
		if err := os.Remove(archivePath(job)); err != nil && !os.IsNotExist(err) {
			log.Printf("image archive cleanup failed: task=%q error=%T", job.TaskID, err)
		}
	}
}

func persistImage(taskID, digest string, data []byte) (string, error) {
	user, err := repository.ImageArchiveOwner(taskID)
	if err != nil {
		return "", errors.New("账号不可用")
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return "", errors.New("存储配置不可读")
	}
	storage := normalizePrivateStorageSetting(settings.Private.Storage)
	ctx := WithUser(context.Background(), user)
	if !canUseGlobalStorage(ctx, storage) {
		return "", errors.New("未开放全局存储")
	}
	provider := activeInspirationProvider(storage)
	if provider.ID == "" {
		for _, candidate := range storage.Providers {
			if candidate.Type == model.StorageProviderTypeWebDAV && candidate.CapacityExceeded {
				return "", errors.New("WebDAV 容量超限")
			}
		}
		return "", errors.New("全局 WebDAV 同步未启用")
	}
	object, found, err := repository.StoredImage(user.ID, provider.ID, digest)
	if err != nil {
		return "", errors.New("文件索引不可读")
	}
	if !found {
		if provider.CapacityExceeded || provider.CapacityBytes+int64(len(data)) > storage.CapacityLimitBytes {
			return "", errors.New("WebDAV 容量超限")
		}
		mime := http.DetectContentType(data)
		key := path.Join(provider.PathPrefix, user.ID, "image-archive", digest+extensionForContentType(mime))
		object = model.StorageObject{ID: uuid.NewString(), ProviderID: provider.ID, ObjectKey: key, CreatedBy: user.ID, CreatedAt: now(), SHA256: digest, MimeType: mime, Bytes: int64(len(data))}
		if err := putWebDAVObject(provider, key, data); err != nil {
			if strings.Contains(err.Error(), "507") {
				return "", errors.New("WebDAV 空间不足")
			}
			return "", errors.New("WebDAV 写入失败")
		}
	}
	stream, err := getWebDAVObjectStream(provider, object.ObjectKey, object.Bytes, "")
	if err != nil {
		return "", errors.New("WebDAV 回读失败")
	}
	defer stream.Body.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(stream.Body, int64(len(data))+1))
	if err != nil || size != int64(len(data)) || hex.EncodeToString(hash.Sum(nil)) != digest {
		return "", errors.New("WebDAV 内容校验失败")
	}
	if !found {
		if _, err := repository.SaveStorageObject(object); err != nil {
			return "", errors.New("文件索引写入失败")
		}
	}
	return object.ID, nil
}
