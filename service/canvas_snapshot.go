package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	canvasSnapshotInterval = 5 * time.Minute
	canvasSnapshotKeep     = 30
	canvasSnapshotListMax  = 50
)

// maybeCreateCanvasSnapshot 在内容变化且距上次快照超过间隔时记一条历史版本。
func maybeCreateCanvasSnapshot(project model.CanvasProject) {
	createCanvasSnapshot(project, false)
}

// forceCanvasSnapshot 忽略时间间隔立即记一条历史版本，用于回滚前的兜底。
func forceCanvasSnapshot(project model.CanvasProject) {
	createCanvasSnapshot(project, true)
}

func createCanvasSnapshot(project model.CanvasProject, force bool) {
	data := strings.TrimSpace(project.ProjectData)
	if data == "" {
		return
	}
	hash := canvasSnapshotHash(data)
	last, found, err := repository.LastCanvasSnapshot(project.UserID, project.ID)
	if err != nil {
		return
	}
	if found {
		if last.Hash == hash {
			return
		}
		if !force {
			if parsed, parseErr := time.Parse(time.RFC3339, last.CreatedAt); parseErr == nil && time.Since(parsed) < canvasSnapshotInterval {
				return
			}
		}
	}
	_ = repository.SaveCanvasSnapshot(model.CanvasProjectSnapshot{
		ID:          newID("canvas-snapshot"),
		UserID:      project.UserID,
		ProjectID:   project.ID,
		ProjectData: data,
		Hash:        hash,
		Bytes:       len(data),
		Nodes:       canvasSnapshotNodeCount(data),
		CreatedAt:   now(),
	})
	_ = repository.TrimCanvasSnapshots(project.UserID, project.ID, canvasSnapshotKeep)
}

// ListCurrentUserCanvasSnapshots 返回当前用户某个画布的历史版本摘要。
func ListCurrentUserCanvasSnapshots(ctx context.Context, projectID string) ([]model.CanvasProjectSnapshot, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return nil, errors.New("缺少画布 ID")
	}
	return repository.ListCanvasSnapshots(user.ID, projectID, canvasSnapshotListMax)
}

// RestoreCurrentUserCanvasSnapshot 把指定历史版本写回当前画布。
func RestoreCurrentUserCanvasSnapshot(ctx context.Context, projectID string, snapshotID string) (json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	projectID = strings.TrimSpace(projectID)
	snapshot, found, err := repository.GetCanvasSnapshot(user.ID, projectID, strings.TrimSpace(snapshotID))
	if err != nil {
		return nil, err
	}
	if !found || strings.TrimSpace(snapshot.ProjectData) == "" {
		return nil, errors.New("历史版本不存在")
	}
	// 回滚会覆盖当前画布，先把当前内容强制存一份，避免回滚本身变成不可逆操作。
	current, ok, err := repository.GetUserCanvasProject(user.ID, projectID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errors.New("画布项目已删除")
	}
	forceCanvasSnapshot(current)
	raw, err := withCanvasUpdatedAt(json.RawMessage(snapshot.ProjectData), time.Now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return nil, err
	}
	project, err := canvasProjectFromRaw(user.ID, raw)
	if err != nil {
		return nil, err
	}
	saved, err := repository.SaveUserCanvasProject(project, current.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if saved.DeletedAt != "" {
		return nil, errors.New("画布项目已删除")
	}
	return json.RawMessage(saved.ProjectData), nil
}

func canvasSnapshotHash(data string) string {
	sum := sha256.Sum256([]byte(data))
	return hex.EncodeToString(sum[:])
}

// canvasSnapshotNodeCount 统计快照里的节点数量，用于历史列表展示。
func canvasSnapshotNodeCount(data string) int {
	var payload struct {
		Nodes []json.RawMessage `json:"nodes"`
	}
	if err := json.Unmarshal([]byte(data), &payload); err != nil {
		return 0
	}
	return len(payload.Nodes)
}

func withCanvasUpdatedAt(raw json.RawMessage, updatedAt string) (json.RawMessage, error) {
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, errors.New("画布历史数据无效")
	}
	payload["updatedAt"] = updatedAt
	next, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	return json.RawMessage(next), nil
}
