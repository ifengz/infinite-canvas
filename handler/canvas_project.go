package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/service"
)

func UserCanvasProjects(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	if query.Get("idsOnly") == "1" {
		ids, err := service.CurrentUserCanvasProjectIDs(r.Context())
		if err != nil {
			FailError(w, err)
			return
		}
		OK(w, ids)
		return
	}
	projects, err := service.CurrentUserCanvasProjects(r.Context(), query.Get("id"))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, projects)
}

func SaveUserCanvasProject(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Data          json.RawMessage `json:"data"`
		BaseUpdatedAt string          `json:"baseUpdatedAt"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
		len(request.Data) == 0 {
		Fail(w, "数据内容不能为空")
		return
	}

	project, err := service.SaveCurrentUserCanvasProject(
		r.Context(),
		request.Data,
		request.BaseUpdatedAt,
	)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, project)
}

func SyncUserCanvasProjects(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Projects []json.RawMessage `json:"projects"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "画布项目参数无效")
		return
	}

	projects, err := service.SyncCurrentUserCanvasProjects(
		r.Context(),
		request.Projects,
	)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, projects)
}

func UserCanvasSnapshots(w http.ResponseWriter, r *http.Request, projectID string) {
	items, err := service.ListCurrentUserCanvasSnapshots(r.Context(), projectID)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func RestoreUserCanvasSnapshot(w http.ResponseWriter, r *http.Request, projectID string, snapshotID string) {
	project, err := service.RestoreCurrentUserCanvasSnapshot(r.Context(), projectID, snapshotID)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, project)
}
