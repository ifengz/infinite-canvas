package model

// CanvasProjectSnapshot 保存画布项目的历史版本，用于回溯和恢复。
type CanvasProjectSnapshot struct {
	ID          string `json:"id" gorm:"primaryKey"`
	UserID      string `json:"userId" gorm:"index:idx_canvas_snapshots_owner,priority:1"`
	ProjectID   string `json:"projectId" gorm:"size:191;index:idx_canvas_snapshots_owner,priority:2"`
	ProjectData string `json:"projectData,omitempty"`
	Hash        string `json:"hash" gorm:"size:64"`
	Bytes       int    `json:"bytes"`
	Nodes       int    `json:"nodes"`
	CreatedAt   string `json:"createdAt" gorm:"size:64;index:idx_canvas_snapshots_owner,priority:3"`
}
