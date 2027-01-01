package model

const DesktopLayers = "gemini-desktop-layers"

type CanvasImageTask struct {
	Archives        []ImageArchive `json:"archives,omitempty" gorm:"-"`
	ID              string   `json:"id" gorm:"primaryKey"`
	UserID          string   `json:"userId" gorm:"index:idx_canvas_image_tasks_user_source_node,priority:1;index:idx_canvas_image_tasks_user_source_status_created_at,priority:1"`
	UserDisplayName string   `json:"userDisplayName" gorm:"size:191"`
	Source          string   `json:"source" gorm:"index:idx_canvas_image_tasks_user_source_node,priority:2;index:idx_canvas_image_tasks_user_source_status_created_at,priority:2"`
	SourceID        string   `json:"sourceId" gorm:"index:idx_canvas_image_tasks_user_source_node,priority:3"`
	NodeID          string   `json:"nodeId" gorm:"index:idx_canvas_image_tasks_user_source_node,priority:4"`
	Model           string   `json:"model" gorm:"size:191;index:idx_canvas_image_tasks_model_list,priority:1"`
	ChannelID       string   `json:"channelId" gorm:"size:191"`
	UserChannelID   string   `json:"userChannelId" gorm:"size:191"`
	ChannelName     string   `json:"channelName" gorm:"size:191"`
	WorkflowRef     string   `json:"workflowRef,omitempty" gorm:"type:text"`
	Credits         float64  `json:"credits,omitempty" gorm:"type:decimal(20,2)"`
	AmountCNY       float64  `json:"amountCny,omitempty" gorm:"type:decimal(20,4)"`
	UpstreamBilling string   `json:"upstreamBilling,omitempty" gorm:"type:text"`
	UpstreamPoints  float64  `json:"upstreamPoints,omitempty" gorm:"type:decimal(20,4)"`
	CostSource      string   `json:"costSource,omitempty" gorm:"size:16"`
	Status          string   `json:"status" gorm:"size:32;index:idx_canvas_image_tasks_status_completed_at,priority:1;index:idx_canvas_image_tasks_user_source_status_created_at,priority:3"`
	Progress        int      `json:"progress"`
	ProgressNote    string   `json:"progressNote,omitempty" gorm:"size:255;index:idx_canvas_image_tasks_model_list,priority:6"`
	Prompt          string   `json:"prompt" gorm:"type:text"`
	GenerationType  string   `json:"generationType" gorm:"size:32"`
	Feature         string   `json:"feature" gorm:"size:32"`
	Endpoint        string   `json:"endpoint" gorm:"size:191"`
	ContentType     string   `json:"contentType" gorm:"size:191"`
	RequestBody     string   `json:"requestBody" gorm:"type:text"`
	ResponseBody    string   `json:"responseBody"`
	Error           string   `json:"error" gorm:"type:text"`
	ErrorDetail     string   `json:"errorDetail" gorm:"type:text"`
	ImageURL        string   `json:"imageUrl"`
	ImageURLs       []string `json:"imageUrls" gorm:"serializer:json"`
	HasImage        bool     `json:"hasImage,omitempty" gorm:"->;-:migration;column:has_image"`
	StorageKey      string   `json:"storageKey" gorm:"size:1024"`
	Width           int      `json:"width"`
	Height          int      `json:"height"`
	MimeType        string   `json:"mimeType" gorm:"size:191"`
	Bytes           int64    `json:"bytes"`
	CreatedAt       string   `json:"createdAt" gorm:"size:64;index:idx_canvas_image_tasks_created_at;index:idx_canvas_image_tasks_user_source_status_created_at,priority:4;index:idx_canvas_image_tasks_model_list,priority:2"`
	UpdatedAt       string   `json:"updatedAt" gorm:"size:64;index:idx_canvas_image_tasks_model_list,priority:3"`
	StartedAt       string   `json:"startedAt" gorm:"size:64;index:idx_canvas_image_tasks_model_list,priority:4"`
	CompletedAt     string   `json:"completedAt" gorm:"size:64;index:idx_canvas_image_tasks_status_completed_at,priority:2;index:idx_canvas_image_tasks_model_list,priority:5"`
}

type ImageArchive struct {
	TaskID    string `json:"-" gorm:"primaryKey;size:191"`
	Position  int    `json:"position" gorm:"primaryKey;autoIncrement:false"`
	Status    string `json:"status" gorm:"size:16;index:idx_archive_due,priority:1"`
	NextAt    int64  `json:"-" gorm:"index:idx_archive_due,priority:2"`
	Attempts  int    `json:"attempts"`
	Error     string `json:"error,omitempty" gorm:"size:191"`
	ObjectID  string `json:"-" gorm:"size:191;index"`
}

type CanvasImageTaskList struct {
	Items []CanvasImageTask `json:"items"`
	Total int               `json:"total"`
}
