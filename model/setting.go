package model

import "encoding/json"

type SettingKey string

const (
	SettingKeyPublic                 SettingKey = "public"
	SettingKeyPrivate                SettingKey = "private"
	SettingKeyAgentSkillsInitialized SettingKey = "agent-skills-initialized"
	SettingKeyPromptSources          SettingKey = "prompt-sources"

	StorageProviderTypeS3     = "s3"
	StorageProviderTypeWebDAV = "webdav"
)

// ModelChannel 模型渠道配置。
type ModelChannel struct {
	ID           string            `json:"id"`
	Protocol     string            `json:"protocol"`
	Name         string            `json:"name"`
	BaseURL      string            `json:"baseUrl"`
	APIKey       string            `json:"apiKey"`
	APIKeys      []string          `json:"apiKeys,omitempty"`
	Headers      map[string]string `json:"headers,omitempty"`
	Models       []string          `json:"models"`
	Weight       int               `json:"weight"`
	Timeout      int               `json:"timeout"`
	Enabled      bool              `json:"enabled"`
	Remark       string            `json:"remark"`
	UploadAPIKey string            `json:"uploadApiKey,omitempty"`
	BridgeID     string            `json:"bridgeId,omitempty"`
	ComfyMode    string            `json:"comfyMode,omitempty"`
	ComfyURL     string            `json:"comfyUrl,omitempty"`
	WorkflowDir  string            `json:"workflowDir,omitempty"`
	Workflows    []WorkflowEntry   `json:"workflows,omitempty"`

	ModelCapabilities    map[string]string    `json:"modelCapabilities,omitempty"`
	ParameterTranslation string               `json:"parameterTranslation,omitempty"`
	CostProvider         string               `json:"costProvider,omitempty"`
	Billing              *ModelChannelBilling `json:"billing,omitempty"`
}

// ModelChannelBilling 渠道上游计费口径，用于生成记录里的上游成本对账。
// Unit 取 image/request/second；PointsPerCNY 表示多少上游点数折合 1 元。
type ModelChannelBilling struct {
	Unit          string  `json:"unit"`
	PointsPerUnit float64 `json:"pointsPerUnit"`
	PointsPerCNY  float64 `json:"pointsPerCny"`
	UnitPriceCNY  float64 `json:"unitPriceCny"`
	CostPath      string  `json:"costPath,omitempty"`
	Note          string  `json:"note,omitempty"`
}

type WorkflowFieldMapping struct {
	ID                 string `json:"id,omitempty"`
	NodeID             string `json:"nodeId"`
	ClassType          string `json:"classType,omitempty"`
	FieldName          string `json:"fieldName"`
	FieldType          string `json:"fieldType,omitempty"`
	Label              string `json:"label,omitempty"`
	Role               string `json:"role,omitempty"`
	SafeToOverride     *bool  `json:"safeToOverride,omitempty"`
	OptionsSource      string `json:"optionsSource,omitempty"`
	Source             string `json:"source,omitempty"`
	SourceIndex        int    `json:"sourceIndex,omitempty"`
	ImageOrder         int    `json:"imageOrder,omitempty"`
	FieldValue         any    `json:"fieldValue,omitempty"`
	Value              any    `json:"value,omitempty"`
	Default            any    `json:"default,omitempty"`
	DefaultValue       any    `json:"defaultValue,omitempty"`
	Enabled            *bool  `json:"enabled,omitempty"`
	Required           bool   `json:"required,omitempty"`
	RandomEnabled      bool   `json:"randomEnabled,omitempty"`
	BindPrompt         bool   `json:"bindPrompt,omitempty"`
	SourceFromUpstream bool   `json:"sourceFromUpstream,omitempty"`
	SourceAutomatic    *bool  `json:"sourceAutomatic,omitempty"`
	Options            []any  `json:"options,omitempty"`
	Min                any    `json:"min,omitempty"`
	Max                any    `json:"max,omitempty"`
	Step               any    `json:"step,omitempty"`
}

type WorkflowEntry struct {
	Provider      string                 `json:"provider"`
	Kind          string                 `json:"kind"`
	WorkflowID    string                 `json:"workflowId"`
	Title         string                 `json:"title"`
	ShortName     string                 `json:"shortName,omitempty"`
	SortOrder     int                    `json:"sortOrder,omitempty"`
	Capability    string                 `json:"capability"`
	Enabled       bool                   `json:"enabled"`
	Fields        []WorkflowFieldMapping `json:"fields"`
	WorkflowJSON  map[string]any         `json:"workflowJson,omitempty"`
	WorkflowGraph map[string]any         `json:"workflowGraph,omitempty"`
}

type WorkflowSummary struct {
	Provider   string         `json:"provider"`
	Kind       string         `json:"kind"`
	WorkflowID string         `json:"workflowId"`
	Title      string         `json:"title"`
	ShortName  string         `json:"shortName,omitempty"`
	SortOrder  int            `json:"sortOrder,omitempty"`
	Capability string         `json:"capability"`
	Enabled    bool           `json:"enabled"`
	Inputs     WorkflowInputs `json:"inputs"`
}

// WorkflowInputs 工作流运行前需要用户提供的输入摘要，供前端在提交前弹出填写/涂抹面板。
type WorkflowInputs struct {
	Prompt         bool                 `json:"prompt,omitempty"`
	PromptRequired bool                 `json:"promptRequired,omitempty"`
	Mask           bool                 `json:"mask,omitempty"`
	MaskRequired   bool                 `json:"maskRequired,omitempty"`
	AspectRatio    bool                 `json:"aspectRatio,omitempty"`
	ImageSlots     int                  `json:"imageSlots,omitempty"`
	Scale          *WorkflowScaleInput  `json:"scale,omitempty"`
	Toggle         *WorkflowToggleInput `json:"toggle,omitempty"`
}

// WorkflowScaleInput 放大类工作流暴露给用户的倍率字段。
type WorkflowScaleInput struct {
	NodeID    string   `json:"nodeId"`
	FieldName string   `json:"fieldName"`
	Default   int      `json:"default"`
	Options   []string `json:"options,omitempty"`
}

// WorkflowToggleInput 工作流暴露给用户的布尔开关字段（如控制是否走预处理分支）。
type WorkflowToggleInput struct {
	NodeID    string `json:"nodeId"`
	FieldName string `json:"fieldName"`
	Default   bool   `json:"default"`
	Label     string `json:"label,omitempty"`
}

// ModelCost 模型算力点配置。
type ModelCost struct {
	Model      string  `json:"model"`
	Resolution string  `json:"resolution,omitempty"`
	Credits    float64 `json:"credits"`
}

// ModelPrice 模型上游成本价配置（按模型 + 分辨率 + 质量档）。
// ModelPriceSourceAuto 表示价格由定时任务从上游拉取。
const ModelPriceSourceAuto = "auto"

type ModelPrice struct {
	Model      string  `json:"model"`
	Provider   string  `json:"provider,omitempty"`
	Resolution string  `json:"resolution,omitempty"`
	Quality    string  `json:"quality,omitempty"`
	UnitPrice  float64 `json:"unitPrice"`
	Source     string  `json:"source,omitempty"`
	UpdatedAt  string  `json:"updatedAt,omitempty"`
}

// PublicModelChannelSetting 公开模型渠道配置。
type PublicModelChannelSetting struct {
	AvailableModels           []string                 `json:"availableModels"`
	VisionModels              []string                 `json:"visionModels"`
	AvailableWorkflows        []string                 `json:"availableWorkflows"`
	ModelCosts                []ModelCost              `json:"modelCosts"`
	ModelPrices               []ModelPrice             `json:"modelPrices"`
	ModelDescriptions         map[string]string        `json:"modelDescriptions,omitempty"`
	Channels                  []PublicModelChannelInfo `json:"channels"`
	DefaultModel              string                   `json:"defaultModel"`
	DefaultImageModel         string                   `json:"defaultImageModel"`
	DefaultVideoModel         string                   `json:"defaultVideoModel"`
	DefaultTextModel          string                   `json:"defaultTextModel"`
	DefaultLayerModel         string                   `json:"defaultLayerModel"`
	DesktopEnabled            bool                     `json:"desktopEnabled"`
	DefaultAgentModel         string                   `json:"defaultAgentModel"`
	DefaultAgentFallbackModel string                   `json:"defaultAgentFallbackModel"`
	DefaultAgentImageModel    string                   `json:"defaultAgentImageModel"`
	DefaultPromptModel        string                   `json:"defaultPromptModel"`
	PromptThinkingEnabled     bool                     `json:"promptThinkingEnabled"`
	DefaultAudioModel         string                   `json:"defaultAudioModel"`
	SystemPrompt              string                   `json:"systemPrompt"`
	SystemPrompts             SystemPromptSetting      `json:"systemPrompts"`
	AllowCustomChannel        *bool                    `json:"allowCustomChannel"`
	AllowUserRemoteChannel    *bool                    `json:"allowUserRemoteChannel"`
}

type SystemPromptSetting struct {
	Image         string `json:"image"`
	Video         string `json:"video"`
	Text          string `json:"text"`
	Workflow      string `json:"workflow"`
	WorkflowAgent string `json:"workflowAgent"`
}

type PublicModelChannelInfo struct {
	ParameterTranslationModels []string          `json:"parameterTranslationModels,omitempty"`
	ID                         string            `json:"id"`
	Protocol                   string            `json:"protocol"`
	Name                       string            `json:"name"`
	BaseURL                    string            `json:"baseUrl"`
	Models                     []string          `json:"models"`
	Weight                     int               `json:"weight"`
	Timeout                    int               `json:"timeout"`
	Enabled                    bool              `json:"enabled"`
	Remark                     string            `json:"remark"`
	Workflows                  []WorkflowSummary `json:"workflows,omitempty"`

	ModelCapabilities map[string]string `json:"modelCapabilities,omitempty"`
	CostProvider      string            `json:"costProvider,omitempty"`
}

// PublicSetting 公开配置。
type PublicSetting struct {
	ModelChannel PublicModelChannelSetting `json:"modelChannel"`
	Auth         PublicAuthSetting         `json:"auth"`
	Storage      PublicStorageSetting      `json:"storage"`
}

type PublicStorageSetting struct {
	Mode                    string `json:"mode"`
	AllowUserProvider       bool   `json:"allowUserProvider"`
	AllowUserGlobalProvider bool   `json:"allowUserGlobalProvider"`
}

type PublicStorageConfig struct {
	PublicStorageSetting
	AutoSyncAllAssets bool `json:"autoSyncAllAssets"`
	InspirationCloud  bool `json:"inspirationCloud"`
}

type PublicAuthSetting struct {
	AllowRegister *bool                    `json:"allowRegister"`
	LinuxDo       PublicLinuxDoAuthSetting `json:"linuxDo"`
}

type PublicLinuxDoAuthSetting struct {
	Enabled bool `json:"enabled"`
}

// PrivateSetting 私有配置。
type PrivateSetting struct {
	DesktopAddress string                `json:"desktopAddress,omitempty"`
	Channels       []ModelChannel        `json:"channels"`
	ComfyUI        ComfyUISetting        `json:"comfyui"`
	PromptSync     PromptSyncSetting     `json:"promptSync"`
	ModelPriceSync ModelPriceSyncSetting `json:"modelPriceSync"`
	AILog          AILogSetting          `json:"aiLog"`
	Auth           PrivateAuthSetting    `json:"auth"`
	Storage        PrivateStorageSetting `json:"storage"`
}

// ComfyUISetting 后台「ComfyUI配置」页签：后端直连 ComfyUI 的地址、参数与工作流。
type ComfyUISetting struct {
	Name      string          `json:"name"`
	Enabled   bool            `json:"enabled"`
	URL       string          `json:"url"`
	Timeout   int             `json:"timeout"`
	Workflows []WorkflowEntry `json:"workflows"`
}

type AILogSetting struct {
	LocalDirectReportEnabled *bool               `json:"localDirectReportEnabled"`
	Cleanup                  AILogCleanupSetting `json:"cleanup"`
}

type AILogCleanupSetting struct {
	Enabled       *bool  `json:"enabled"`
	RetentionDays int    `json:"retentionDays"`
	Cron          string `json:"cron"`
}

type PrivateStorageSetting struct {
	Mode                    string                      `json:"mode"`
	AllowUserProvider       bool                        `json:"allowUserProvider"`
	AllowUserGlobalProvider bool                        `json:"allowUserGlobalProvider"`
	AutoSyncAllAssets       bool                        `json:"autoSyncAllAssets"`
	Providers               []StorageProvider           `json:"providers"`
	RoundRobinCursor        int                         `json:"roundRobinCursor"`
	CapacityCheck           StorageCapacityCheckSetting `json:"capacityCheck"`
	CapacityLimitBytes      int64                       `json:"capacityLimitBytes"`
}

type StorageProvider struct {
	ID                  string `json:"id"`
	Name                string `json:"name"`
	Type                string `json:"type"`
	Endpoint            string `json:"endpoint"`
	AllowPrivateNetwork bool   `json:"allowPrivateNetwork,omitempty"`
	Region              string `json:"region"`
	Bucket              string `json:"bucket"`
	BucketInHost        bool   `json:"bucketInHost,omitempty"`
	AccessKeyID         string `json:"accessKeyId"`
	SecretAccessKey     string `json:"secretAccessKey"`
	PublicBaseURL       string `json:"publicBaseUrl"`
	PathPrefix          string `json:"pathPrefix"`
	Username            string `json:"username"`
	Password            string `json:"password"`
	Weight              int    `json:"weight"`
	Enabled             bool   `json:"enabled"`
	OwnerUserID         string `json:"ownerUserId"`
	CapacityBytes       int64  `json:"capacityBytes"`
	CapacityCheckedAt   string `json:"capacityCheckedAt"`
	CapacityExceeded    bool   `json:"capacityExceeded"`
}

type StorageCapacityCheckSetting struct {
	Enabled *bool  `json:"enabled"`
	Cron    string `json:"cron"`
}

// PromptSyncSetting 提示词定时同步配置。
type PromptSyncSetting struct {
	Enabled *bool  `json:"enabled"`
	Cron    string `json:"cron"`
}

// ModelPriceSyncSetting 模型成本价定时拉取配置。
type ModelPriceSyncSetting struct {
	Enabled      *bool  `json:"enabled"`
	Cron         string `json:"cron"`
	LastSyncAt   string `json:"lastSyncAt,omitempty"`
	LastSyncNote string `json:"lastSyncNote,omitempty"`
}

type PrivateAuthSetting struct {
	LinuxDo PrivateLinuxDoAuthSetting `json:"linuxDo"`
}

type PrivateLinuxDoAuthSetting struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
}

// Setting 系统配置。
type Setting struct {
	Key       SettingKey      `json:"key" gorm:"primaryKey"`
	Value     json.RawMessage `json:"value" gorm:"serializer:json"`
	CreatedAt string          `json:"createdAt" gorm:"size:64"`
	UpdatedAt string          `json:"updatedAt" gorm:"size:64"`
}

// Settings 系统公开和私有配置。
type Settings struct {
	Public  PublicSetting  `json:"public"`
	Private PrivateSetting `json:"private"`
}
