package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/studio-b12/gowebdav"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const MaxInspirationBytes = 32 << 20

func Inspirations(ctx context.Context, query model.Query) (model.InspirationPage, error) {
	user, _ := UserFromContext(ctx)
	query.Normalize()
	return repository.ListInspirations(user.ID, query)
}

func activeInspirationProvider(storage model.PrivateStorageSetting) model.StorageProvider {
	for _, provider := range storage.Providers {
		if storage.AutoSyncAllAssets && provider.Enabled && provider.Type == model.StorageProviderTypeWebDAV && storageProviderConfigured(provider) {
			return provider
		}
	}
	return model.StorageProvider{}
}

func inspirationProvider(ctx context.Context, id string) (model.StorageProvider, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return model.StorageProvider{}, err
	}
	storage := normalizePrivateStorageSetting(settings.Private.Storage)
	if canUseGlobalStorage(ctx, storage) {
		if provider := activeInspirationProvider(storage); id == "" && provider.ID != "" {
			return provider, nil
		}
		for _, provider := range storage.Providers {
			if id != "" && provider.ID == id && provider.Type == model.StorageProviderTypeWebDAV && storageProviderConfigured(provider) {
				return provider, nil
			}
		}
	}
	return model.StorageProvider{}, safeMessageError{message: "灵感库需要启用全局 WebDAV 和全部素材云端同步"}
}

func inspirationSource(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || len(raw) > 4096 {
		return ""
	}
	parsed.RawQuery, parsed.Fragment, parsed.ForceQuery = "", "", false
	return parsed.String()
}

func SaveInspiration(ctx context.Context, data []byte, title, source, imageSource string) (bool, error) {
	mime := http.DetectContentType(data)
	if len(data) > MaxInspirationBytes || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp" && mime != "image/gif") {
		return false, safeMessageError{message: "请选择 32 MB 以内的 PNG、JPEG、WebP 或 GIF"}
	}
	provider, err := inspirationProvider(ctx, "")
	if err != nil {
		return false, err
	}
	user, _ := UserFromContext(ctx)
	digest := sha256Hex(data)
	previous, err := repository.FindInspiration(user.ID, digest)
	if err != nil || (previous.ID != "" && !previous.Deleting) {
		return false, err
	}
	if previous.Deleting {
		if err := ChangeInspiration(ctx, previous.ID, "delete"); err != nil {
			return false, err
		}
	}
	name := []rune(strings.TrimSpace(title))
	if len(name) == 0 {
		name = []rune("参考图")
	}
	item := model.Inspiration{
		ID: uuid.NewString(), OwnerID: user.ID, Digest: &digest, ProviderID: provider.ID,
		Title: string(name[:min(len(name), 160)]), SourceURL: inspirationSource(source), SourceImageURL: inspirationSource(imageSource),
		MimeType: mime, Bytes: int64(len(data)), Created: time.Now().UnixMilli(),
	}
	return storeInspiration(provider, item, data)
}

func storeInspiration(provider model.StorageProvider, item model.Inspiration, data []byte) (bool, error) {
	item.ObjectKey = provider.PathPrefix + "/inspirations/" + item.ID + "." + strings.TrimPrefix(item.MimeType, "image/")
	err := putWebDAVObject(provider, item.ObjectKey, data)
	if gowebdav.IsErrCode(err, http.StatusLocked) {
		time.Sleep(100 * time.Millisecond)
		err = putWebDAVObject(provider, item.ObjectKey, data)
	}
	if err != nil {
		return false, err
	}
	saved, err := repository.CreateInspiration(item)
	if !saved {
		err = errors.Join(err, removeInspirationFile(provider, item.ObjectKey))
	}
	return saved, err
}

func CopyInspiration(ctx context.Context, id string) (string, error) {
	user, _ := UserFromContext(ctx)
	item, err := repository.GetInspiration(user.ID, id, true)
	if err != nil {
		return "", err
	}
	if item.Digest == nil {
		return "", safeMessageError{message: "请选择灵感库中的图片"}
	}
	provider, err := inspirationProvider(ctx, item.ProviderID)
	if err != nil {
		return "", err
	}
	stream, err := getWebDAVObjectStream(provider, item.ObjectKey, item.Bytes, "")
	if err != nil {
		return "", err
	}
	defer stream.Body.Close()
	data, err := io.ReadAll(io.LimitReader(stream.Body, MaxInspirationBytes+1))
	if err != nil {
		return "", err
	}
	if int64(len(data)) != item.Bytes || sha256Hex(data) != *item.Digest {
		return "", safeMessageError{message: "灵感原图校验失败"}
	}
	duplicate := model.Inspiration{ID: uuid.NewString(), OwnerID: user.ID, ProviderID: item.ProviderID, MimeType: item.MimeType, Bytes: item.Bytes, Created: time.Now().UnixMilli()}
	saved, err := storeInspiration(provider, duplicate, data)
	if err != nil {
		return "", err
	}
	if !saved {
		return "", safeMessageError{message: "画布副本保存失败"}
	}
	return duplicate.ID, nil
}

func ReadInspiration(ctx context.Context, id string) (model.Inspiration, io.ReadCloser, error) {
	user, _ := UserFromContext(ctx)
	item, err := repository.GetInspiration(user.ID, id, true)
	if err != nil {
		return item, nil, err
	}
	provider, err := inspirationProvider(ctx, item.ProviderID)
	if err != nil {
		return item, nil, err
	}
	stream, err := getWebDAVObjectStream(provider, item.ObjectKey, item.Bytes, "")
	return item, stream.Body, err
}

func removeInspirationFile(provider model.StorageProvider, key string) error {
	client, err := newWebDAVClient(provider)
	if err != nil {
		return err
	}
	if err := client.Remove(key); err != nil && !gowebdav.IsErrNotFound(err) {
		return err
	}
	return nil
}

func ChangeInspiration(ctx context.Context, id, action string) error {
	user, _ := UserFromContext(ctx)
	item, err := repository.GetInspiration(user.ID, id, false)
	if err != nil {
		return err
	}
	switch action {
	case "share", "unshare":
		return repository.SetInspirationShared(user.ID, id, action == "share")
	case "delete":
		provider, err := inspirationProvider(ctx, item.ProviderID)
		if err != nil {
			return err
		}
		if err := repository.MarkInspirationDeleting(user.ID, id); err != nil {
			return err
		}
		if err := removeInspirationFile(provider, item.ObjectKey); err != nil {
			return err
		}
		return repository.DeleteInspiration(user.ID, id)
	default:
		return safeMessageError{message: "不支持的灵感操作"}
	}
}
