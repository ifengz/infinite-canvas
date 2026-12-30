package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

type adminChannelActionRequest struct {
	Index   *int               `json:"index"`
	Channel model.ModelChannel `json:"channel"`
	Model   string             `json:"model"`
}

func Settings(w http.ResponseWriter, r *http.Request) {
	// 公开配置（含模型列表）随时可能被后台修改，禁止浏览器/代理缓存，
	// 否则用户端会长时间停留在旧模型列表。
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	settings, err := service.PublicSettings()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, settings)
}

func AdminSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := service.AdminSettings()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, settings)
}

func AdminSaveSettings(w http.ResponseWriter, r *http.Request) {
	var settings service.SettingsChange
	if err := json.NewDecoder(r.Body).Decode(&settings); err != nil {
		Fail(w, "设置参数无效")
		return
	}
	result, err := service.SaveSettings(settings)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminSaveModelCapabilities(w http.ResponseWriter, r *http.Request) {
	var request struct {
		ChannelID string                                   `json:"channelId"`
		Changes   map[string]service.ModelCapabilityChange `json:"changes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "模型分类参数无效")
		return
	}
	if err := service.SaveModelCapabilities(request.ChannelID, request.Changes); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}

func AdminSyncModelPrices(w http.ResponseWriter, r *http.Request) {
	if err := service.SyncModelPricesFromUpstreamWithLock(); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}

func AdminChannelModels(w http.ResponseWriter, r *http.Request) {
	var request adminChannelActionRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	models, err := service.AdminChannelModels(request.Index, request.Channel)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, models)
}

func AdminTestChannelModel(w http.ResponseWriter, r *http.Request) {
	var request adminChannelActionRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	result, err := service.AdminTestChannelModel(request.Index, request.Channel, request.Model)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}
