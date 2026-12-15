package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/service"
)

// AdminComfyUIWorkflows 列出 ComfyUI 机器上保存的工作流。
func AdminComfyUIWorkflows(w http.ResponseWriter, r *http.Request) {
	names, err := service.ListComfyUIWorkflows(r.Context(), r.URL.Query().Get("url"))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, names)
}

// AdminComfyUIWorkflowInspect 读取 ComfyUI 机器上的单条工作流并转换为 API 格式与字段映射。
func AdminComfyUIWorkflowInspect(w http.ResponseWriter, r *http.Request) {
	var request struct {
		URL  string `json:"url"`
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "请求参数无效")
		return
	}
	entry, err := service.InspectComfyUIWorkflow(r.Context(), request.URL, request.Name)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, entry)
}
