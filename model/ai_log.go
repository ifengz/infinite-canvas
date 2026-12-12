package model

type AICallLog struct {
	ID              string  `json:"id" gorm:"primaryKey"`
	UserID          string  `json:"userId" gorm:"index"`
	UserDisplayName string  `json:"userDisplayName" gorm:"->;-:migration"`
	Endpoint        string  `json:"endpoint" gorm:"index"`
	Method          string  `json:"method" gorm:"size:16"`
	Model           string  `json:"model" gorm:"index"`
	ChannelID       string  `json:"channelId" gorm:"index"`
	ChannelName     string  `json:"channelName" gorm:"size:191"`
	Status          int     `json:"status" gorm:"index"`
	Failed          bool    `json:"failed" gorm:"-"`
	DurationMs      int64   `json:"durationMs"`
	Credits         float64 `json:"credits" gorm:"type:decimal(20,2)"`
	AmountCNY       float64 `json:"amountCny,omitempty" gorm:"-"`
	UpstreamPoints  float64 `json:"upstreamPoints,omitempty" gorm:"-"`
	CostSource      string  `json:"costSource,omitempty" gorm:"-"`
	ClientReported  bool    `json:"clientReported,omitempty" gorm:"-"`
	MediaTask       bool    `json:"mediaTask,omitempty" gorm:"-"`
	RequestBody     string  `json:"requestBody" gorm:"type:text"`
	ResponseBody    string  `json:"responseBody" gorm:"type:text"`
	Error           string  `json:"error" gorm:"type:text"`
	CreatedAt       string  `json:"createdAt" gorm:"index"`
}

type AICallLogList struct {
	Items []AICallLog `json:"items"`
	Total int         `json:"total"`
}

type UsageGroup struct {
	Date            string `json:"date" gorm:"column:usage_day"`
	Kind            string `json:"kind"`
	UserID          string `json:"userId"`
	UserDisplayName string `json:"userDisplayName"`
	ChannelID       string `json:"channelId"`
	ChannelName     string `json:"channelName"`
	Model           string `json:"model"`
}

type UsageRecord struct {
	UsageGroup     `gorm:"embedded"`
	Status         string
	AmountCNY      float64
	UpstreamPoints float64
	CostSource     string
}

type UsageSummary struct {
	UsageGroup
	Count          int     `json:"count"`
	ActualCount    int     `json:"actualCount"`
	EstimatedCount int     `json:"estimatedCount"`
	Actual         float64 `json:"actual"`
	Estimated      float64 `json:"estimated"`
}
