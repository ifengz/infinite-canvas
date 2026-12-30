package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash/maphash"
	"image"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/studio-b12/gowebdav"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"golang.org/x/sync/singleflight"
	"gorm.io/gorm"
)

var imageLocks [1024]sync.Mutex
var imageSeed = maphash.MakeSeed()
var spoolLock sync.Mutex
var archiveReads singleflight.Group
var archiveWake = make(chan struct{}, 2)

const archiveRetention = 24 * time.Hour

func lockImageContent(digest string) func() {
	lock := &imageLocks[maphash.String(imageSeed, digest)%uint64(len(imageLocks))]
	lock.Lock()
	return lock.Unlock
}

func StartImageArchives(ctx context.Context) func() {
	if err := repository.ResumeImageArchives(false); err != nil {
		log.Printf("image archive local recovery failed: %v", err)
	}
	var workers sync.WaitGroup
	for worker := range 2 {
		workers.Go(func() {
			var nextRecovery time.Time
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
				} else if worker == 0 && time.Now().After(nextRecovery) {
					nextRecovery = time.Now().Add(time.Minute)
					settings, loadErr := repository.GetSettings()
					if loadErr != nil {
						log.Printf("image archive settings read failed: %v", loadErr)
					} else if activeInspirationProvider(settings.Private.Storage).ID != "" {
						if err := repository.ResumeImageArchives(true); err != nil {
							log.Printf("image archive resume failed: %v", err)
						}
					}
					if err := repository.RequeueFailedImageArchive(); err != nil {
						log.Printf("image archive recovery failed: %T", err)
					}
				}
				select {
				case <-ctx.Done():
					return
				case <-archiveWake:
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
	if err != nil {
		return err
	}
	used := len(entries)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".part") {
			continue
		}
		if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) > 15*time.Minute {
			if os.Remove(filepath.Join(dir, entry.Name())) == nil {
				used--
			}
		}
	}
	if used >= 16 {
		return errors.New("临时空间不足")
	}
	temp := name + ".part"
	defer os.Remove(temp)
	if err := os.WriteFile(temp, data, 0600); err != nil {
		return err
	}
	return os.Rename(temp, name)
}

func archiveSource(job model.ImageArchive, wait time.Duration) ([]byte, error) {
	// 预览可以提前停止等待，后台归档继续复用同一次下载。
	result := archiveReads.DoChan(archivePath(job), func() (any, error) {
		data, err := loadArchiveSource(job)
		// 预览先读完（包括前台等待超时）时，保留这次下载，供稍后的归档复用。
		if err == nil && wait > 0 && job.Status == "pending" && job.Error != repository.ArchiveWaitingForWebDAV {
			name := archivePath(job)
			if stageErr := stageArchive(name, data); stageErr != nil {
				log.Printf("image preview staging failed: task=%q position=%d error=%T", job.TaskID, job.Position, stageErr)
			} else if jobs, lookupErr := repository.ImageArchives([]string{job.TaskID}); lookupErr != nil {
				log.Printf("image preview status lookup failed: task=%q error=%T", job.TaskID, lookupErr)
			} else {
				// 等待前取到的任务状态可能已过期。避免在 worker 清理后留下孤儿文件。
				if job.Position >= len(jobs) || jobs[job.Position].Status != "pending" || jobs[job.Position].Error == repository.ArchiveWaitingForWebDAV {
					if err := os.Remove(name); err != nil && !os.IsNotExist(err) {
						log.Printf("image preview cleanup failed: task=%q error=%T", job.TaskID, err)
					}
				}
			}
		}
		return data, err
	})
	var read singleflight.Result
	if wait == 0 {
		read = <-result
	} else {
		select {
		case read = <-result:
		case <-time.After(wait):
			return nil, errors.New("等待原图超时，请稍后重试")
		}
	}
	if read.Err != nil {
		return nil, read.Err
	}
	return read.Val.([]byte), nil
}

func loadArchiveSource(job model.ImageArchive) ([]byte, error) {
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
	data, err := fetchImageSource(source, 45*time.Second)
	if err == nil {
		return data, nil
	}
	saved, _, savedErr := savedImageResult(task, job.Position)
	if savedErr != nil {
		return nil, errors.New("生成源和已同步结果均不可读")
	}
	if len(saved) == 0 {
		return nil, err
	}
	return validatedImage(bytes.NewReader(saved))
}

func LogImageTiming(fields map[string]any) {
	data, err := json.Marshal(fields)
	if err != nil {
		log.Printf("image_timing encode_failed=%T", err)
		return
	}
	log.Printf("image_timing %s", data)
}

var errArchiveDisabled = errors.New("全局 WebDAV 同步未启用")

// 删除暂存前独立核对任务中的原图，不能用临时文件本身证明可恢复。
func hasInlineArchive(job model.ImageArchive, data []byte) bool {
	task, found, err := repository.GetAdminCanvasImageTaskImage(job.TaskID)
	if err != nil || !found || task.Status != "completed" {
		return false
	}
	source := task.ImageURL
	if job.Position > 0 {
		if job.Position >= len(task.ImageURLs) {
			return false
		}
		source = task.ImageURLs[job.Position]
	}
	if !strings.HasPrefix(source, "data:image/") {
		return false
	}
	stored, err := readImageSource(source, 0)
	return err == nil && bytes.Equal(stored, data)
}

func processImageArchive(job model.ImageArchive) {
	started := time.Now()
	job.Attempts++
	data, err := archiveSource(job, 0)
	sourced := time.Now()
	var stageErr error
	inline := err == nil && hasInlineArchive(job, data)
	if err == nil {
		if !inline {
			stageErr = stageArchive(archivePath(job), data)
			if stageErr != nil {
				log.Printf("image archive staging unavailable: task=%q position=%d error=%T", job.TaskID, job.Position, stageErr)
			}
		}
		digest := sha256Hex(data)
		defer lockImageContent(digest)()
		job.ObjectID, err = persistImage(job.TaskID, digest, data)
	}
	var next int64
	job.Status, job.Error = "ready", ""
	deferred := errors.Is(err, errArchiveDisabled) && inline
	if deferred {
		job.Status, job.Error, next = "pending", repository.ArchiveWaitingForWebDAV, math.MaxInt64
	} else if err != nil {
		job.Status, job.Error = "failed", err.Error()
		delays := [...]time.Duration{5 * time.Second, 30 * time.Second, 2 * time.Minute, 10 * time.Minute}
		if job.Attempts <= len(delays) {
			job.Status = "pending"
			next = time.Now().Add(delays[job.Attempts-1]).UnixMilli()
		} else if info, statErr := os.Stat(archivePath(job)); statErr == nil {
			expires := info.ModTime().Add(archiveRetention)
			if time.Now().Before(expires) {
				job.Status = "pending"
				next = min(expires.UnixMilli(), time.Now().Add(time.Hour).UnixMilli())
			}
		}
		if job.Status == "failed" && job.Attempts == 5 {
			// 给前端转存和远端存储留出恢复时间。旧失败记录 next_at 为零，空闲时即可补一次。
			next = time.Now().Add(time.Hour).UnixMilli()
		}
		if stageErr != nil {
			job.Error += "；临时盘已满或不可写"
		}
		log.Printf("image archive %s task=%q position=%d attempt=%d reason=%s", job.Status, job.TaskID, job.Position, job.Attempts, job.Error)
	}
	finishErr := repository.FinishImageArchive(job, next)
	if finishErr != nil {
		log.Printf("image archive finish failed: task=%q error=%T", job.TaskID, finishErr)
	} else if job.Status != "pending" || deferred {
		if err := os.Remove(archivePath(job)); err != nil && !os.IsNotExist(err) {
			log.Printf("image archive cleanup failed: task=%q error=%T", job.TaskID, err)
		}
	}
	fields := map[string]any{
		"event": "archive", "task_id": job.TaskID, "position": job.Position, "attempt": job.Attempts,
		"status": job.Status, "finish_failed": finishErr != nil, "stage_failed": stageErr != nil,
		"source_ms": sourced.Sub(started).Milliseconds(), "archive_store_ms": time.Since(sourced).Milliseconds(),
	}
	if len(data) > 0 {
		fields["image_bytes"] = len(data)
		if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
			fields["width"], fields["height"] = cfg.Width, cfg.Height
		}
	}
	LogImageTiming(fields)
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
		return "", errArchiveDisabled
	}
	object, found, err := repository.StoredImage(user.ID, provider.ID, digest)
	if err != nil {
		return "", errors.New("文件索引不可读")
	}
	if !found {
		mime := http.DetectContentType(data)
		key := path.Join(provider.PathPrefix, user.ID, "image-archive", digest+extensionForContentType(mime))
		object = model.StorageObject{ID: uuid.NewString(), ProviderID: provider.ID, ObjectKey: key, CreatedBy: user.ID, CreatedAt: now(), SHA256: digest, MimeType: mime, Bytes: int64(len(data))}
	}
	if err := ensureArchive(provider, object, data, storage.CapacityLimitBytes, found); err != nil {
		return "", err
	}
	if !found {
		if _, err := repository.SaveStorageObject(object); err != nil {
			return "", errors.New("文件索引写入失败")
		}
	}
	return object.ID, nil
}

func ensureArchive(provider model.StorageProvider, object model.StorageObject, data []byte, limit int64, existing bool) error {
	if existing {
		valid, err := verifyArchive(provider, object, object.SHA256, int64(len(data)))
		if err != nil || valid {
			return err
		}
	}
	if provider.CapacityExceeded || provider.CapacityBytes+int64(len(data)) > limit {
		return errors.New("WebDAV 容量超限")
	}
	if err := putWebDAVObject(provider, object.ObjectKey, data); err != nil {
		if strings.Contains(err.Error(), "507") {
			return errors.New("WebDAV 空间不足")
		}
		return errors.New("WebDAV 写入失败")
	}
	valid, err := verifyArchive(provider, object, object.SHA256, int64(len(data)))
	if err != nil {
		return err
	}
	if !valid {
		return errors.New("WebDAV 内容校验失败")
	}
	return nil
}

func verifyArchive(provider model.StorageProvider, object model.StorageObject, digest string, expected int64) (bool, error) {
	stream, err := getWebDAVObjectStream(provider, object.ObjectKey, object.Bytes, "")
	if err != nil {
		if gowebdav.IsErrNotFound(err) {
			return false, nil
		}
		return false, errors.New("WebDAV 回读失败")
	}
	defer stream.Body.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(stream.Body, expected+1))
	if err != nil {
		return false, errors.New("WebDAV 回读中断")
	}
	return size == expected && hex.EncodeToString(hash.Sum(nil)) == digest, nil
}
