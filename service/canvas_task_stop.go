package service

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var canvasTaskRuns sync.Map

type canvasTaskRun struct {
	cancel context.CancelFunc
}

func canvasTaskModel(kind string) (any, error) {
	switch kind {
	case "image":
		return &model.CanvasImageTask{}, nil
	case "video":
		return &model.VideoTask{}, nil
	case "audio":
		return &model.CanvasAudioTask{}, nil
	}
	return nil, errors.New("不支持的任务类型")
}

func CanvasTaskContext(kind, userID, id string) (context.Context, func(), error) {
	task, err := canvasTaskModel(kind)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	key := kind + ":" + userID + ":" + id
	run := &canvasTaskRun{cancel: cancel}
	canvasTaskRuns.Store(key, run)
	cleanup := func() {
		canvasTaskRuns.CompareAndDelete(key, run)
		cancel()
	}
	stopped, err := repository.CanvasTaskStopped(userID, id, task)
	if err != nil || stopped {
		cleanup()
		if err == nil {
			err = context.Canceled
		}
	}
	return ctx, cleanup, err
}

func StopCanvasTask(userID, kind, id string, workflow bool, source string) (bool, error) {
	source = strings.TrimSpace(source)
	if source == "" {
		source = "canvas"
	}
	if source != "canvas" && (kind != "video" || source != "video-workbench") {
		return false, errors.New("不支持的任务来源")
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return false, errors.New("缺少任务 ID")
	}
	task, err := canvasTaskModel(kind)
	if err != nil {
		return false, err
	}
	current := time.Now().UTC()
	if workflow {
		id = workflowTaskID(userID, kind, id)
	} else if kind == "video" && strings.HasPrefix(id, "client_video_task_") {
		stamp := current.Format(time.RFC3339Nano)
		task = &model.VideoTask{ID: id, UserID: userID, Source: source, Status: "cancelled", CreatedAt: stamp, UpdatedAt: stamp, CompletedAt: stamp}
	}
	stopped, comfyCleanup, err := repository.StopCanvasTask(userID, id, source, task, current)
	if err != nil {
		return false, err
	}
	if stopped {
		if run, ok := canvasTaskRuns.Load(kind + ":" + userID + ":" + id); ok {
			run.(*canvasTaskRun).cancel()
		}
		// 直连 ComfyUI 的任务：通知 ComfyUI 中断实际执行，否则它会在机器上一直跑到结束。
		// 中断失败只记录、不影响本地停止（ComfyUI 可能已停机或任务已结束）。
		if err := interruptComfyWorkflowOnStop(userID, id); err != nil {
			log.Printf("停止任务 %s 时中断 ComfyUI 失败：%v", id, err)
		}
		if comfyCleanup {
			WakeComfyBridgePoller()
		}
	}
	return stopped, nil
}

// interruptComfyWorkflowOnStop 若该任务走 ComfyUI 直连，向 ComfyUI 发送中断请求。
func interruptComfyWorkflowOnStop(userID, id string) error {
	snapshot, found, err := workflowTaskSnapshot(userID, id)
	if err != nil || !found || snapshot.upstreamID == "" || snapshot.ref == "" {
		return err
	}
	var ref WorkflowRef
	if err := json.Unmarshal([]byte(snapshot.ref), &ref); err != nil {
		return nil
	}
	resolved, err := resolveWorkflowForUser(model.AuthUser{ID: userID, Role: model.UserRoleAdmin}, ref, false)
	if err != nil || resolved.Channel.Protocol != "comfyui" {
		return err
	}
	// Bridge 模式由 Bridge 侧处理，这里只处理直连。
	if strings.TrimSpace(resolved.Channel.BridgeID) != "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return InterruptComfyDirectTask(ctx, resolved.Channel, snapshot.upstreamID)
}
