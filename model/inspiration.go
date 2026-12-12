package model

type Inspiration struct {
	ID             string  `json:"id" gorm:"primaryKey;size:36"`
	OwnerID        string  `json:"-" gorm:"size:191;uniqueIndex:idx_inspiration_owner_hash"`
	Digest         *string `json:"-" gorm:"size:64;uniqueIndex:idx_inspiration_owner_hash"`
	Deleting       bool    `json:"-"`
	ProviderID     string  `json:"-"`
	ObjectKey      string  `json:"-"`
	Title          string  `json:"title" gorm:"size:160"`
	SourceURL      string  `json:"sourceUrl,omitempty"`
	SourceImageURL string  `json:"sourceImageUrl,omitempty"`
	MimeType       string  `json:"mimeType"`
	Bytes          int64   `json:"bytes"`
	Created        int64   `json:"created" gorm:"index"`
	Shared         bool    `json:"shared" gorm:"index"`
}

type InspirationPage struct {
	Items []Inspiration `json:"items"`
	Total int64         `json:"total"`
}
