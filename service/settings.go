package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var adminModelHTTPClient = &http.Client{Timeout: 30 * time.Second}

func PublicSettings() (model.PublicSetting, error) {
	settings, err := repository.GetSettings()
	settings = normalizeSettings(settings)
	settings.Public.ModelChannel.Channels = publicChannelInfos(comfySystemChannels(settings.Private), settings.Public.ModelChannel.AvailableModels, settings.Public.ModelChannel.AvailableWorkflows)
	if len(settings.Public.ModelChannel.AvailableModels) == 0 {
		settings.Public.ModelChannel.AvailableModels = enabledChannelModels(settings.Private.Channels)
	}
	return settings.Public, err
}

func UserCanUseRemoteModelChannel(user model.AuthUser) bool {
	if user.Role == model.UserRoleAdmin {
		return true
	}
	settings, err := PublicSettings()
	return err == nil && settings.ModelChannel.AllowUserRemoteChannel != nil && *settings.ModelChannel.AllowUserRemoteChannel
}

type AdminSettingsSnapshot struct {
	model.Settings
	PublicVersion  string `json:"publicVersion"`
	PrivateVersion string `json:"privateVersion"`
}

type SettingsChange struct {
	Public         *model.PublicSetting  `json:"public"`
	Private        *model.PrivateSetting `json:"private"`
	Channels       []model.ModelChannel  `json:"channels"`
	PublicVersion  string                `json:"publicVersion"`
	PrivateVersion string                `json:"privateVersion"`
}

func settingsVersion(section any) (string, error) {
	data, err := json.Marshal(section)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", sha256.Sum256(data)), nil
}

func adminSnapshot(settings model.Settings) (AdminSettingsSnapshot, error) {
	public, err := settingsVersion(settings.Public)
	if err != nil {
		return AdminSettingsSnapshot{}, err
	}
	private, err := settingsVersion(settings.Private)
	if err != nil {
		return AdminSettingsSnapshot{}, err
	}
	return AdminSettingsSnapshot{Settings: hidePrivateAPIKeys(settings), PublicVersion: public, PrivateVersion: private}, nil
}

func AdminSettings() (AdminSettingsSnapshot, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return AdminSettingsSnapshot{}, err
	}
	return adminSnapshot(normalizeSettings(settings))
}

func SaveSettings(change SettingsChange) (AdminSettingsSnapshot, error) {
	if change.Public == nil && change.Private == nil && change.Channels == nil {
		return AdminSettingsSnapshot{}, safeMessageError{"缺少待保存的配置"}
	}
	if change.Channels != nil && change.Private != nil {
		return AdminSettingsSnapshot{}, safeMessageError{"请单独保存渠道列表"}
	}
	result, err := repository.UpdateSettings(now(), change.apply)
	if err != nil {
		return AdminSettingsSnapshot{}, err
	}
	RefreshPromptSyncScheduler()
	RefreshModelPriceSyncScheduler()
	RefreshStorageCapacityScheduler()
	RefreshAILogCleanupScheduler()
	return adminSnapshot(result)
}

func (change SettingsChange) apply(current model.Settings) (model.Settings, error) {
	saved := normalizeSettings(current)
	settings := saved
	if change.Public != nil {
		version, err := settingsVersion(saved.Public)
		if err != nil {
			return model.Settings{}, err
		}
		if change.PublicVersion != version {
			return model.Settings{}, safeMessageError{"公开配置已更新，请刷新后重新编辑"}
		}
		settings.Public = *change.Public
	}
	settings.Public.ModelChannel.DesktopEnabled = saved.Public.ModelChannel.DesktopEnabled
	if change.Private != nil || change.Channels != nil {
		version, err := settingsVersion(saved.Private)
		if err != nil {
			return model.Settings{}, err
		}
		if change.PrivateVersion != version {
			return model.Settings{}, safeMessageError{"私有配置已更新，请刷新后重新编辑"}
		}
		if change.Channels != nil {
			settings.Private.Channels = change.Channels
		} else {
			settings.Private = *change.Private
		}
		settings.Private = normalizePrivateSetting(settings.Private)
		settings.Private.DesktopAddress = saved.Private.DesktopAddress
		keepPrivateAPIKeys(&settings, saved)
		keepPrivateAuthSecrets(&settings, saved)
		keepPrivateStorageSecrets(&settings, saved)
	}
	settings = normalizeSettings(settings)
	for _, channel := range settings.Private.Channels {
		if _, err := ParameterTranslationModels(channel.ParameterTranslation); err != nil {
			return model.Settings{}, fmt.Errorf("渠道 %s：%w", channel.Name, err)
		}
	}
	if err := validateEnabledStorageProviderTypes(settings.Private.Storage.Providers); err != nil {
		return model.Settings{}, err
	}
	return settings, nil
}

type ModelCapabilityChange struct {
	Before string `json:"before"`
	After  string `json:"after"`
}

func SaveModelCapabilities(channelID string, changes map[string]ModelCapabilityChange) error {
	if channelID == "" || len(changes) == 0 {
		return safeMessageError{"请选择渠道和模型"}
	}
	return repository.UpdatePrivateSetting(now(), func(setting *model.PrivateSetting) (bool, error) {
		var target *model.ModelChannel
		for index := range setting.Channels {
			channel := &setting.Channels[index]
			if channel.ID != channelID {
				continue
			}
			if target != nil {
				return false, safeMessageError{"渠道 ID 重复，请先检查渠道配置"}
			}
			target = channel
		}
		if target == nil || isWorkflowChannelProtocol(target.Protocol) {
			return false, safeMessageError{"渠道不存在或不支持模型分类，请刷新后重试"}
		}
		return applyModelCapabilities(target, changes)
	})
}

func applyModelCapabilities(channel *model.ModelChannel, changes map[string]ModelCapabilityChange) (bool, error) {
	valid := []string{"auto", "image", "video", "text", "audio"}
	models := make(map[string]bool, len(channel.Models))
	for _, name := range channel.Models {
		models[name] = true
	}
	changed := false
	for name, change := range changes {
		if name == "" || !models[name] || !slices.Contains(valid, change.Before) || !slices.Contains(valid, change.After) {
			return false, safeMessageError{"模型不存在或分类无效"}
		}
		current, manual := channel.ModelCapabilities[name]
		if !manual {
			current = "auto"
		}
		if current == change.After {
			continue
		}
		if current != change.Before {
			return false, safeMessageError{fmt.Sprintf("模型 %s 的分类已变化，请刷新后重试", name)}
		}
		if change.After == "auto" {
			delete(channel.ModelCapabilities, name)
		} else {
			if channel.ModelCapabilities == nil {
				channel.ModelCapabilities = make(map[string]string)
			}
			channel.ModelCapabilities[name] = change.After
		}
		changed = true
	}
	return changed, nil
}

func AdminChannelModels(index *int, channel model.ModelChannel) ([]string, error) {
	resolved, err := resolveAdminChannel(index, channel)
	if err != nil {
		return nil, err
	}
	return fetchAdminChannelModels(resolved)
}

func AdminTestChannelModel(index *int, channel model.ModelChannel, modelName string) (string, error) {
	resolved, err := resolveAdminChannel(index, channel)
	if err != nil {
		return "", err
	}
	translation, err := NewParameterTranslation(resolved, modelName, map[string]any{"prompt": "test", "count": 1})
	if err != nil {
		return "", err
	}
	if translation != nil {
		kind := resolved.ModelCapabilities[modelName]
		if kind == "" {
			kind = "image"
		}
		result, err := translation.Send(context.Background(), kind, false, "")
		if err != nil {
			return "", err
		}
		if len(result.TaskIDs) > 0 {
			return "自定义请求已提交，接口返回任务 ID", nil
		}
		return "自定义请求调用成功", nil
	}
	if adapter, ok := matchModelProtocol(modelConfigTestRules, resolved, modelName); ok {
		return adapter.testModel(resolved, modelName)
	}
	return testAdminChannelModel(resolved, modelName)
}

func normalizeSettings(settings model.Settings) model.Settings {
	settings.Private = normalizePrivateSetting(settings.Private)
	settings.Public = normalizePublicSettingWithChannels(settings.Public, comfySystemChannels(settings.Private))
	return settings
}

func normalizePublicSetting(setting model.PublicSetting) model.PublicSetting {
	return normalizePublicSettingWithChannels(setting, nil)
}

func DefaultSystemPrompts() model.SystemPromptSetting {
	return model.SystemPromptSetting{
		Image:    "",
		Video:    "",
		Text:     "",
		Workflow: "",
		WorkflowAgent: `你是一个用于创建图片创作工作流的产品设计助理。请根据用户需求输出严格 JSON，不要输出 Markdown。
目标：把用户的自然语言需求整理为一个可复用的图片生成工作流。
要求：
1. 工作流必须面向同类型批量创作，变量字段要少而明确。
2. 变量名使用 snake_case，label 使用中文。
3. promptTemplate 必须使用 {{variable_name}} 引用变量。
4. 如果用户需要"多张、系列、组图、文章配图、海报组、写真组、方案集"，mode 使用 multi_image_series；否则使用 single_image。
5. config 只输出必要配置，apiMode 可为 responses、images 或 chat。
6. variables 支持 text、textarea、number、select、boolean。
7. select 类型的 options 必须是字符串数组。
8. 多图工作流必须输出 seriesConfig，用于先生成多条图片提示词草稿。
9. 输出 JSON 结构：
{
  "name": "工作流名称",
  "category": "分类",
  "description": "一句话描述",
  "mode": "single_image",
  "variables": [
    {"key":"product_name","label":"产品名称","type":"text","required":true,"defaultValue":"","options":[]}
  ],
  "config": {
    "promptTemplate": "生成提示词模板",
    "systemPrompt": "系统提示词，可空",
    "model": "",
    "apiMode": "responses",
    "size": "auto",
    "quality": "auto",
    "count": "1",
    "outputFormat": "png",
    "timeout": 600
  },
  "seriesConfig": {
    "targetCount": "4",
    "promptInstruction": "多图拆分规则，可空",
    "reviewRequired": true,
    "concurrency": "3"
  },
  "warnings": []
}`,
	}
}

func normalizePublicSettingWithChannels(setting model.PublicSetting, channels []model.ModelChannel) model.PublicSetting {
	if setting.ModelChannel.AvailableModels == nil {
		setting.ModelChannel.AvailableModels = []string{}
	}
	if setting.ModelChannel.VisionModels == nil {
		setting.ModelChannel.VisionModels = []string{}
	}
	if setting.ModelChannel.AvailableWorkflows == nil {
		setting.ModelChannel.AvailableWorkflows = []string{}
	}
	if setting.ModelChannel.ModelCosts == nil {
		setting.ModelChannel.ModelCosts = []model.ModelCost{}
	}
	if setting.ModelChannel.Channels == nil {
		setting.ModelChannel.Channels = []model.PublicModelChannelInfo{}
	}
	if strings.TrimSpace(setting.ModelChannel.SystemPrompts.Image) == "" {
		setting.ModelChannel.SystemPrompts.Image = DefaultSystemPrompts().Image
	}
	if strings.TrimSpace(setting.ModelChannel.SystemPrompts.Video) == "" {
		setting.ModelChannel.SystemPrompts.Video = DefaultSystemPrompts().Video
	}
	if strings.TrimSpace(setting.ModelChannel.SystemPrompts.Text) == "" {
		setting.ModelChannel.SystemPrompts.Text = DefaultSystemPrompts().Text
	}
	if strings.TrimSpace(setting.ModelChannel.SystemPrompts.Workflow) == "" {
		setting.ModelChannel.SystemPrompts.Workflow = DefaultSystemPrompts().Workflow
	}
	if strings.TrimSpace(setting.ModelChannel.SystemPrompts.WorkflowAgent) == "" {
		setting.ModelChannel.SystemPrompts.WorkflowAgent = DefaultSystemPrompts().WorkflowAgent
	}
	for i := range setting.ModelChannel.ModelCosts {
		setting.ModelChannel.ModelCosts[i].Model = strings.TrimSpace(setting.ModelChannel.ModelCosts[i].Model)
		setting.ModelChannel.ModelCosts[i].Resolution = strings.TrimSpace(setting.ModelChannel.ModelCosts[i].Resolution)
		if setting.ModelChannel.ModelCosts[i].Credits < 0 {
			setting.ModelChannel.ModelCosts[i].Credits = 0
		}
		setting.ModelChannel.ModelCosts[i].Credits = normalizeCredits(setting.ModelChannel.ModelCosts[i].Credits)
	}
	setting.ModelChannel.ModelPrices = normalizeModelPrices(setting.ModelChannel.ModelPrices)
	if setting.ModelChannel.AllowCustomChannel == nil {
		enabled := true
		setting.ModelChannel.AllowCustomChannel = &enabled
	}
	if setting.ModelChannel.AllowUserRemoteChannel == nil {
		enabled := false
		setting.ModelChannel.AllowUserRemoteChannel = &enabled
	}
	if setting.Auth.AllowRegister == nil {
		enabled := true
		setting.Auth.AllowRegister = &enabled
	}
	setting.ModelChannel.AvailableModels = filterEnabledModels(setting.ModelChannel.AvailableModels, enabledChannelModels(channels))
	setting.ModelChannel.VisionModels = filterEnabledModels(setting.ModelChannel.VisionModels, enabledChannelModels(channels))
	workflows := []string{}
	for _, channel := range channels {
		if !isWorkflowChannelProtocol(channel.Protocol) {
			continue
		}
		for _, entry := range channel.Workflows {
			if entry.Enabled && entry.Provider == channel.Protocol {
				workflows = append(workflows, workflowBillingName(WorkflowRef{Scope: "system", ChannelID: channel.ID, Kind: entry.Kind, WorkflowID: entry.WorkflowID}))
			}
		}
	}
	setting.ModelChannel.AvailableWorkflows = filterEnabledModels(setting.ModelChannel.AvailableWorkflows, workflows)
	setting.ModelChannel.DefaultTextModel = repairDefaultModel(setting.ModelChannel.DefaultTextModel, setting.ModelChannel.AvailableModels, isTextModelName)
	setting.ModelChannel.DefaultImageModel = repairDefaultModel(setting.ModelChannel.DefaultImageModel, setting.ModelChannel.AvailableModels, isImageModelName)
	setting.ModelChannel.DefaultVideoModel = repairDefaultModel(setting.ModelChannel.DefaultVideoModel, setting.ModelChannel.AvailableModels, isVideoModelName)
	// 拆层模型没配、不是拆层模型或不在任何已启用渠道里时留空，由用户侧按渠道自动识别；不要像其它默认模型那样兜底挑一个不相关模型。
	// 渠道列表为空时保留已设值，避免一次没读到渠道列表的保存把配置清空（同 repairDefaultModel）。
	if setting.ModelChannel.DefaultLayerModel != "" && setting.ModelChannel.DefaultLayerModel != DesktopLayers {
		channelModels := enabledChannelModels(channels)
		if !isLayerDecompositionModelName(setting.ModelChannel.DefaultLayerModel) || (len(channelModels) > 0 && len(filterEnabledModels([]string{setting.ModelChannel.DefaultLayerModel}, channelModels)) == 0) {
			setting.ModelChannel.DefaultLayerModel = ""
		}
	}
	setting.ModelChannel.DefaultModel = repairDefaultModel(setting.ModelChannel.DefaultModel, setting.ModelChannel.AvailableModels, isTextModelName)
	// 渠道模型未读到时不校验，避免一次空列表保存把已设默认模型清空（同 DefaultLayerModel）。
	if channelModels := enabledChannelModels(channels); len(channelModels) > 0 {
		textOptions := channelModelsForCapability(channels, "text", isTextModelName)
		imageOptions := channelModelsForCapability(channels, "image", isDesignerImageModelName)
		audioOptions := channelModelsForCapability(channels, "audio", isAudioModelName)
		if len(setting.ModelChannel.AvailableModels) > 0 {
			textOptions = filterEnabledModels(textOptions, setting.ModelChannel.AvailableModels)
			imageOptions = filterEnabledModels(imageOptions, setting.ModelChannel.AvailableModels)
			audioOptions = filterEnabledModels(audioOptions, setting.ModelChannel.AvailableModels)
		}
		setting.ModelChannel.DefaultAgentModel = optionalDefaultModel(setting.ModelChannel.DefaultAgentModel, textOptions)
		setting.ModelChannel.DefaultAgentFallbackModel = optionalDefaultModel(setting.ModelChannel.DefaultAgentFallbackModel, textOptions)
		setting.ModelChannel.DefaultAgentImageModel = optionalDefaultModel(setting.ModelChannel.DefaultAgentImageModel, imageOptions)
		setting.ModelChannel.DefaultPromptModel = optionalDefaultModel(setting.ModelChannel.DefaultPromptModel, textOptions)
		setting.ModelChannel.DefaultAudioModel = optionalDefaultModel(setting.ModelChannel.DefaultAudioModel, audioOptions)
	}
	return setting
}

// optionalDefaultModel 校验可选默认模型：留空时保持留空，由前端按对应默认模型兜底；不在候选内则清空，不自动挑模型填入。
func optionalDefaultModel(current string, options []string) string {
	current = strings.TrimSpace(current)
	if current != "" && slices.Contains(options, current) {
		return current
	}
	return ""
}

// channelModelsForCapability 汇总已启用非工作流渠道中属于指定能力的模型，手动分类优先于模型名猜测。
func channelModelsForCapability(channels []model.ModelChannel, capability string, match func(string) bool) []string {
	models := []string{}
	for _, channel := range channels {
		if !channel.Enabled || isWorkflowChannelProtocol(channel.Protocol) {
			continue
		}
		for _, name := range channel.Models {
			kind, manual := channel.ModelCapabilities[name]
			if (manual && kind == capability) || (!manual && match(name)) {
				models = append(models, name)
			}
		}
	}
	return uniqueModelNames(models)
}

// DefaultModelPrices 预置的常用图片模型上游成本价（grsai 模型页公开 ¥/张标价）。
func DefaultModelPrices() []model.ModelPrice {
	seeds := []model.ModelPrice{
		{Model: "gpt-image-2.6", UnitPrice: 0.03},
		{Model: "gpt-image-2.6-sunburst", UnitPrice: 0.14},
		{Model: "gpt-image-2.6-flare", UnitPrice: 0.13},
		{Model: "gpt-image-2.5", UnitPrice: 0.03},
		{Model: "gpt-image-2.5-sunburst", UnitPrice: 0.14},
		{Model: "gpt-image-2.5-flare", UnitPrice: 0.13},
		{Model: "gpt-image-2", UnitPrice: 0.03},
		{Model: "nano-banana-2.1", UnitPrice: 0.06},
		{Model: "nano-banana-2", UnitPrice: 0.06},
		{Model: "nano-banana-pro", UnitPrice: 0.09},
	}
	for i := range seeds {
		seeds[i].Provider = "grsai"
		seeds[i].Source = model.ModelPriceSourceAuto
		seeds[i].UpdatedAt = "seed"
	}
	return seeds
}

const defaultModelPriceSyncCron = "0 9 * * *"

func normalizeModelPriceSyncSetting(setting model.ModelPriceSyncSetting) model.ModelPriceSyncSetting {
	if strings.TrimSpace(setting.Cron) == "" {
		setting.Cron = defaultModelPriceSyncCron
	}
	if setting.Enabled == nil {
		enabled := true
		setting.Enabled = &enabled
	}
	return setting
}

func normalizeModelPrices(items []model.ModelPrice) []model.ModelPrice {
	if items == nil {
		return DefaultModelPrices()
	}
	result := make([]model.ModelPrice, 0, len(items))
	seen := map[string]bool{}
	for _, item := range items {
		item.Model = strings.TrimSpace(item.Model)
		item.Provider = strings.TrimSpace(item.Provider)
		item.Resolution = strings.ToUpper(strings.TrimSpace(item.Resolution))
		item.Quality = strings.ToLower(strings.TrimSpace(item.Quality))
		item.Source = strings.TrimSpace(item.Source)
		item.UpdatedAt = strings.TrimSpace(item.UpdatedAt)
		if item.Model == "" || item.UnitPrice < 0 {
			continue
		}
		key := item.Model + "|" + item.Provider + "|" + item.Resolution + "|" + item.Quality + "|" + item.Source
		if seen[key] {
			continue
		}
		seen[key] = true
		result = append(result, item)
	}
	return result
}

// ModelUnitPriceCNY 按供应商、模型、分辨率、质量档读取上游单价（元/张），未匹配到返回 0。
// provider 为空时匹配任意供应商，保持尚未配置供应商的渠道可用。
// 分辨率从尺寸像素或质量档折算为 1K/2K/4K，与前端 findModelPrice 保持一致。
func ModelUnitPriceCNY(modelName, provider, size, quality string) float64 {
	public, err := PublicSettings()
	if err != nil {
		return 0
	}
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		return 0
	}
	provider = strings.ToLower(strings.TrimSpace(provider))
	resolution := normalizeImageResolution(size, quality)
	q := normalizeImageQuality(quality)
	prices := public.ModelChannel.ModelPrices
	keys := []string{
		modelName + "|" + resolution + "|" + q,
		modelName + "|" + resolution + "|",
		modelName + "||" + q,
		modelName + "||",
	}
	for _, key := range keys {
		for _, item := range prices {
			if strings.TrimSpace(item.Model) != modelName {
				continue
			}
			if provider != "" && strings.ToLower(strings.TrimSpace(item.Provider)) != provider {
				continue
			}
			itemResolution := strings.ToUpper(strings.TrimSpace(item.Resolution))
			itemQuality := normalizeImageQuality(item.Quality)
			if modelName+"|"+itemResolution+"|"+itemQuality == key {
				return item.UnitPrice
			}
		}
	}
	return 0
}

func normalizeImageResolution(size, quality string) string {
	value := strings.ToUpper(strings.TrimSpace(size))
	if match := imageSizePattern.FindStringSubmatch(value); len(match) == 3 {
		longest := 0
		for _, part := range match[1:] {
			if n, err := strconv.Atoi(part); err == nil && n > longest {
				longest = n
			}
		}
		if longest >= 3000 {
			return "4K"
		}
		if longest >= 1500 {
			return "2K"
		}
		return "1K"
	}
	if strings.Contains(value, "4K") {
		return "4K"
	}
	if strings.Contains(value, "2K") {
		return "2K"
	}
	switch normalizeImageQuality(quality) {
	case "high":
		return "4K"
	case "medium":
		return "2K"
	case "low":
		return "1K"
	}
	return "1K"
}

var imageSizePattern = regexp.MustCompile(`(\d+)\s*[X×]\s*(\d+)`)

func normalizeImageQuality(value string) string {
	q := strings.ToLower(strings.TrimSpace(value))
	if q == "auto" {
		return ""
	}
	return q
}

func ModelCost(modelName string, resolutions ...string) (float64, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return 0, err
	}
	modelName = strings.TrimSpace(modelName)
	resolution := ""
	if len(resolutions) > 0 {
		resolution = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(resolutions[0])), "p")
	}
	defaultCredits := 0.0
	for _, item := range normalizePublicSetting(settings.Public).ModelChannel.ModelCosts {
		if item.Model != modelName {
			continue
		}
		if item.Resolution == "" {
			defaultCredits = item.Credits
			continue
		}
		if strings.TrimSuffix(strings.ToLower(item.Resolution), "p") == resolution {
			return item.Credits, nil
		}
	}
	return defaultCredits, nil
}

func normalizePrivateSetting(setting model.PrivateSetting) model.PrivateSetting {
	if setting.Channels == nil {
		setting.Channels = []model.ModelChannel{}
	}
	setting.PromptSync = normalizePromptSyncSetting(setting.PromptSync)
	setting.ModelPriceSync = normalizeModelPriceSyncSetting(setting.ModelPriceSync)
	setting.AILog = normalizeAILogSetting(setting.AILog)
	setting.Storage = normalizePrivateStorageSetting(setting.Storage)
	for i := range setting.Channels {
		if setting.Channels[i].Protocol == "" {
			setting.Channels[i].Protocol = "openai"
		}
		if setting.Channels[i].ID == "" {
			setting.Channels[i].ID = stableModelChannelID(setting.Channels[i])
		}
		if setting.Channels[i].Models == nil {
			setting.Channels[i].Models = []string{}
		}
		if setting.Channels[i].Weight <= 0 {
			setting.Channels[i].Weight = 1
		}
		if setting.Channels[i].Timeout <= 0 {
			setting.Channels[i].Timeout = 600
		}
		setting.Channels[i].Billing = normalizeChannelBilling(setting.Channels[i].Billing)
	}
	setting.ComfyUI = normalizeComfyUISetting(setting.ComfyUI)
	return setting
}

// normalizeChannelBilling 清理渠道上游计费口径，没配点数也没配单价时视为未配置。
func normalizeChannelBilling(billing *model.ModelChannelBilling) *model.ModelChannelBilling {
	if billing == nil {
		return nil
	}
	billing.Unit = strings.TrimSpace(billing.Unit)
	if billing.Unit != "image" && billing.Unit != "second" {
		billing.Unit = "request"
	}
	billing.CostPath = strings.TrimSpace(billing.CostPath)
	billing.Note = strings.TrimSpace(billing.Note)
	if billing.PointsPerUnit < 0 {
		billing.PointsPerUnit = 0
	}
	if billing.PointsPerCNY < 0 {
		billing.PointsPerCNY = 0
	}
	if billing.UnitPriceCNY < 0 {
		billing.UnitPriceCNY = 0
	}
	if billing.PointsPerUnit == 0 && billing.UnitPriceCNY == 0 && billing.CostPath == "" {
		return nil
	}
	return billing
}

func hidePrivateAPIKeys(settings model.Settings) model.Settings {
	for i := range settings.Private.Channels {
		settings.Private.Channels[i].APIKey = ""
		settings.Private.Channels[i].APIKeys = nil
		settings.Private.Channels[i].UploadAPIKey = ""
	}
	for i := range settings.Private.Storage.Providers {
		settings.Private.Storage.Providers[i].SecretAccessKey = ""
		settings.Private.Storage.Providers[i].Password = ""
	}
	settings.Private.Auth.LinuxDo.ClientSecret = ""
	return settings
}

func keepPrivateAPIKeys(settings *model.Settings, saved model.Settings) {
	savedChannels := saved.Private.Channels
	claimed := make([]bool, len(savedChannels))
	// source[i] 指向为第 i 个渠道找回密钥的旧渠道；nil 表示新渠道，密钥留空。
	source := make([]*model.ModelChannel, len(settings.Private.Channels))
	for i := range settings.Private.Channels {
		if isWorkflowChannelProtocol(settings.Private.Channels[i].Protocol) {
			continue
		}
		// 第一遍：按「名称+BaseURL」精确认领，改过名或换过地址的渠道对不上。
		for j := range savedChannels {
			if !claimed[j] && savedChannels[j].Name == settings.Private.Channels[i].Name && savedChannels[j].BaseURL == settings.Private.Channels[i].BaseURL {
				claimed[j] = true
				source[i] = &savedChannels[j]
				break
			}
		}
	}
	for i := range settings.Private.Channels {
		if source[i] != nil || isWorkflowChannelProtocol(settings.Private.Channels[i].Protocol) {
			continue
		}
		// 第二遍：没对上的渠道按未被认领的原位置兜底（原地改名）。
		// 位置已被别的渠道认领时不兜底，避免删除+新增一次保存把别人的密钥串给新渠道。
		if i < len(savedChannels) && !claimed[i] {
			claimed[i] = true
			source[i] = &savedChannels[i]
		}
	}
	for i := range settings.Private.Channels {
		if isWorkflowChannelProtocol(settings.Private.Channels[i].Protocol) {
			for _, channel := range savedChannels {
				if channel.ID != settings.Private.Channels[i].ID || channel.Protocol != settings.Private.Channels[i].Protocol {
					continue
				}
				if strings.TrimSpace(settings.Private.Channels[i].APIKey) == "" {
					settings.Private.Channels[i].APIKey = channel.APIKey
				}
				if strings.TrimSpace(settings.Private.Channels[i].UploadAPIKey) == "" {
					settings.Private.Channels[i].UploadAPIKey = channel.UploadAPIKey
				}
				break
			}
			continue
		}
		if source[i] == nil {
			continue
		}
		if strings.TrimSpace(settings.Private.Channels[i].APIKey) == "" {
			settings.Private.Channels[i].APIKey = source[i].APIKey
		}
		if len(settings.Private.Channels[i].APIKeys) == 0 {
			settings.Private.Channels[i].APIKeys = source[i].APIKeys
		}
	}
}

func keepPrivateAuthSecrets(settings *model.Settings, saved model.Settings) {
	if strings.TrimSpace(settings.Private.Auth.LinuxDo.ClientSecret) == "" {
		settings.Private.Auth.LinuxDo.ClientSecret = saved.Private.Auth.LinuxDo.ClientSecret
	}
}

func findSavedChannel(channel model.ModelChannel, saved []model.ModelChannel, index int) (model.ModelChannel, bool) {
	for _, item := range saved {
		if item.Name == channel.Name && item.BaseURL == channel.BaseURL {
			return item, true
		}
	}
	if index >= 0 && index < len(saved) {
		return saved[index], true
	}
	return model.ModelChannel{}, false
}

func SelectModelChannel(modelName string) (model.ModelChannel, error) {
	return SelectModelChannelForModel(modelName, "", true)
}

func SelectModelChannelForModel(modelName string, channelID string, publicOnly bool) (model.ModelChannel, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return model.ModelChannel{}, err
	}
	privateChannels := normalizePrivateSetting(settings.Private).Channels
	if publicOnly && len(settings.Public.ModelChannel.AvailableModels) > 0 {
		selected := filterEnabledModels(settings.Public.ModelChannel.AvailableModels, enabledChannelModels(privateChannels))
		if len(selected) > 0 && !slices.Contains(selected, modelName) {
			return model.ModelChannel{}, safeMessageError{message: "模型未开放"}
		}
	}
	channels := modelChannelsForModel(privateChannels, modelName)
	if len(channels) == 0 {
		return model.ModelChannel{}, errors.New("没有可用模型渠道")
	}
	if strings.TrimSpace(channelID) != "" {
		for _, channel := range channels {
			if channel.ID == channelID {
				return channel, nil
			}
		}
		return model.ModelChannel{}, errors.New("指定模型渠道不可用")
	}
	total := 0
	for _, channel := range channels {
		total += channel.Weight
	}
	hit := rand.Intn(total)
	for _, channel := range channels {
		hit -= channel.Weight
		if hit < 0 {
			return channel, nil
		}
	}
	return channels[0], nil
}

func HTTPClientForChannel(channel model.ModelChannel) *http.Client {
	timeout := channel.Timeout
	if timeout <= 0 {
		timeout = 600
	}
	return &http.Client{Timeout: time.Duration(timeout) * time.Second}
}

func BuildModelChannelURL(channel model.ModelChannel, path string) string {
	return modelProtocolForChannel(channel).buildURL(channel, path)
}

func buildOpenAIModelChannelURL(channel model.ModelChannel, path string) string {
	baseURL := normalizeModelChannelBaseURL(channel.BaseURL)
	lowerBaseURL := strings.ToLower(baseURL)
	if !strings.HasSuffix(lowerBaseURL, "/v1") && !strings.HasSuffix(lowerBaseURL, "/api/v3") && !strings.HasSuffix(lowerBaseURL, "/api/plan/v3") && !strings.HasSuffix(lowerBaseURL, "/api/paas/v4") {
		baseURL += "/v1"
	}
	return baseURL + path
}

func normalizeModelChannelBaseURL(baseURL string) string {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	parsed, err := url.Parse(baseURL)
	if err == nil && parsed.Scheme != "" && parsed.Host != "" {
		path := strings.TrimRight(parsed.Path, "/")
		lowerPath := strings.ToLower(path)
		for _, versionPath := range []string{"/api/plan/v3", "/api/paas/v4"} {
			if index := strings.Index(lowerPath, versionPath); index >= 0 {
				end := index + len(versionPath)
				if len(lowerPath) == end || lowerPath[end] == '/' {
					parsed.Path = path[:end]
					parsed.RawPath = ""
					parsed.RawQuery = ""
					parsed.Fragment = ""
					return strings.TrimRight(parsed.String(), "/")
				}
			}
		}
	}
	return baseURL
}

func isArkAgentPlanChannel(channel model.ModelChannel) bool {
	if !IsArkChannel(channel) {
		return false
	}
	baseURL := strings.ToLower(normalizeModelChannelBaseURL(channel.BaseURL))
	return strings.HasSuffix(baseURL, "/api/plan/v3")
}

func enabledChannelModels(channels []model.ModelChannel) []string {
	models := []string{}
	for _, channel := range channels {
		if !channel.Enabled || isWorkflowChannelProtocol(channel.Protocol) {
			continue
		}
		models = append(models, channel.Models...)
	}
	return uniqueModelNames(models)
}

func filterEnabledModels(models []string, options []string) []string {
	allowed := map[string]bool{}
	for _, modelName := range options {
		allowed[modelName] = true
	}
	result := []string{}
	for _, modelName := range uniqueModelNames(models) {
		if allowed[modelName] {
			result = append(result, modelName)
		}
	}
	return result
}

func uniqueModelNames(models []string) []string {
	result := []string{}
	seen := map[string]bool{}
	for _, item := range models {
		name := strings.TrimSpace(item)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		result = append(result, name)
	}
	return result
}

func repairDefaultModel(current string, models []string, preferred func(string) bool) string {
	current = strings.TrimSpace(current)
	// 可用模型为空时保留管理员已设的默认值，避免一次没读到渠道列表的保存把默认模型清空。
	if len(models) == 0 {
		return current
	}
	for _, item := range models {
		if item == current {
			return current
		}
	}
	for _, item := range models {
		if preferred(item) {
			return item
		}
	}
	if len(models) > 0 {
		return models[0]
	}
	return ""
}

func isVideoModelName(modelName string) bool {
	name := strings.ToLower(strings.TrimSpace(modelName))
	if kind := AutoDLModelKind(modelName); kind != "unsupported" {
		return kind == "video"
	}
	return name == "magi-2" || name == "apimart-zoe" || name == "minimax-h3" || strings.Contains(name, "happywan") || strings.Contains(name, "seedance") || strings.Contains(name, "video") || (strings.Contains(name, "sd") && !strings.Contains(name, "sdxl"))
}

func isImageModelName(modelName string) bool {
	if AutoDLModelKind(modelName) != "unsupported" {
		return false
	}
	name := strings.ToLower(strings.TrimSpace(modelName))
	return strings.Contains(name, "seedream") || strings.Contains(name, "gpt-image") || strings.Contains(name, "image")
}

// 设计师下拉还支持不含 image 的生图别名，手动分类由 channelModelsForCapability 优先处理。
func isDesignerImageModelName(modelName string) bool {
	name := strings.ToLower(modelName)
	if isVideoModelName(name) || isAudioModelName(name) {
		return false
	}
	if isImageModelName(name) {
		return true
	}
	for _, alias := range []string{"nano-banana", "cogview", "dall-e", "dalle", "gemini-2.5-flash", "gemini-3-pro", "gemini-3.1-flash", "flux", "kontext", "ideogram", "recraft", "sdxl", "stable-diffusion", "midjourney", "gemini-omni-character", "grok-imagine"} {
		if strings.Contains(name, alias) {
			return true
		}
	}
	return false
}

func isTextModelName(modelName string) bool {
	return AutoDLModelKind(modelName) != "audio" && !isImageModelName(modelName) && !isVideoModelName(modelName) && !isAudioModelName(modelName)
}

func isAudioModelName(modelName string) bool {
	if kind := AutoDLModelKind(modelName); kind != "unsupported" {
		return kind == "audio"
	}
	name := strings.ToLower(strings.TrimSpace(modelName))
	for _, key := range []string{"audio", "tts", "speech", "voice", "music", "sound", "elevenlabs", "suno", "lyrics", "vocal", "midi", "wav"} {
		if strings.Contains(name, key) {
			return true
		}
	}
	return false
}

func isLayerDecompositionModelName(modelName string) bool {
	name := strings.ToLower(strings.TrimSpace(modelName))
	return strings.Contains(name, "nano-banana-3") || strings.Contains(name, "layer-decomposition") || strings.Contains(name, "layerize") || strings.Contains(name, "qwen-image-layered")
}

func normalizeModelChannel(channel model.ModelChannel) model.ModelChannel {
	if channel.Protocol == "" {
		channel.Protocol = "openai"
	}
	if channel.ID == "" {
		channel.ID = stableModelChannelID(channel)
	}
	if channel.Models == nil {
		channel.Models = []string{}
	}
	if channel.Weight <= 0 {
		channel.Weight = 1
	}
	if channel.Timeout <= 0 {
		channel.Timeout = 600
	}
	return channel
}

func isWorkflowChannelProtocol(protocol string) bool {
	return protocol == "runninghub" || protocol == "comfyui"
}

func resolveAdminChannel(index *int, channel model.ModelChannel) (model.ModelChannel, error) {
	resolved := normalizeModelChannel(channel)
	if strings.TrimSpace(resolved.APIKey) == "" {
		settings, err := repository.GetSettings()
		if err != nil {
			return model.ModelChannel{}, err
		}
		saved := normalizePrivateSetting(settings.Private).Channels
		if index != nil && *index >= 0 && *index < len(saved) {
			if len(resolved.APIKeys) == 0 {
				resolved.APIKeys = saved[*index].APIKeys
			}
			if resolved.APIKey == "" {
				resolved.APIKey = saved[*index].APIKey
			}
			if resolved.BaseURL == "" {
				resolved.BaseURL = saved[*index].BaseURL
			}
			if resolved.Name == "" {
				resolved.Name = saved[*index].Name
			}
		}
		if savedChannel, ok := findSavedChannel(resolved, saved, -1); ok {
			if len(resolved.APIKeys) == 0 {
				resolved.APIKeys = savedChannel.APIKeys
			}
			if resolved.APIKey == "" {
				resolved.APIKey = savedChannel.APIKey
			}
		}
	}
	if strings.TrimSpace(resolved.BaseURL) == "" {
		return model.ModelChannel{}, safeMessageError{message: "缺少接口地址"}
	}
	if strings.TrimSpace(resolved.APIKey) == "" {
		return model.ModelChannel{}, safeMessageError{message: "缺少 API Key"}
	}
	return resolved, nil
}

func fetchAdminChannelModels(channel model.ModelChannel) ([]string, error) {
	adapter, _ := matchModelProtocol(modelDiscoveryRules, channel, "")
	return adapter.models(channel)
}

func fetchOpenAIAdminChannelModels(channel model.ModelChannel) ([]string, error) {
	request, err := http.NewRequest(http.MethodGet, BuildModelChannelURL(channel, "/models"), nil)
	if err != nil {
		return nil, err
	}
	SetModelChannelAuthHeader(request, channel)
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return nil, safeMessageError{message: "读取模型失败：上游接口无响应或网络不可达"}
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		if response.StatusCode == http.StatusNotFound && isArkAgentPlanChannel(channel) {
			return nil, safeMessageError{message: "火山方舟 Agent Plan 未提供 OpenAI /models 模型列表接口，请手动填写模型名称，例如 doubao-seedance-2.0。"}
		}
		return nil, readAdminChannelError(body, response.StatusCode, "读取模型失败")
	}
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	_ = json.Unmarshal(body, &payload)
	result := make([]string, 0, len(payload.Data))
	for _, item := range payload.Data {
		if strings.TrimSpace(item.ID) != "" {
			result = append(result, item.ID)
		}
	}
	sort.Strings(result)
	return result, nil
}

func isKIEAdminChannel(channel model.ModelChannel) bool {
	protocol := strings.ToLower(strings.TrimSpace(channel.Protocol))
	baseURL := strings.ToLower(strings.TrimSpace(channel.BaseURL))
	return protocol == "kie" || strings.Contains(baseURL, "kie.ai")
}

func kieMarketModels() []string {
	return []string{
		"bytedance/seedream",
		"bytedance/seedream-v4-text-to-image",
		"bytedance/seedream-v4-edit",
		"seedream/4.5-text-to-image",
		"seedream/4.5-edit",
		"seedream/5-lite-text-to-image",
		"seedream/5-lite-image-to-image",
		"seedream/5-pro-text-to-image",
		"seedream/5-pro-image-to-image",
		"seedream/5-pro-layer-decomposition",
		"z-image",
		"nano-banana-2",
		"nano-banana-2-lite",
		"google/imagen4-fast",
		"google/imagen4-ultra",
		"google/imagen4",
		"google/nano-banana-edit",
		"google/nano-banana",
		"nano-banana-pro",
		"flux-2/pro-image-to-image",
		"flux-2/pro-text-to-image",
		"flux-2/flex-image-to-image",
		"flux-2/flex-text-to-image",
		"grok-imagine-image-2-0/text-to-image",
		"grok-imagine/text-to-image",
		"grok-imagine/image-to-image",
		"gpt-image/1.5-text-to-image",
		"gpt-image/1.5-image-to-image",
		"gpt-image-2-text-to-image",
		"gpt-image-2-image-to-image",
		"topaz/image-upscale",
		"recraft/remove-background",
		"recraft/crisp-upscale",
		"ideogram/character-edit",
		"ideogram/character-remix",
		"ideogram/character",
		"ideogram/v3-text-to-image",
		"ideogram/v3-edit",
		"ideogram/v3-remix",
		"qwen/text-to-image",
		"qwen/image-to-image",
		"qwen/image-edit",
		"qwen2/image-edit",
		"qwen2/text-to-image",
		"wan/2-7-image",
		"wan/2-7-image-pro",
		"grok-imagine/text-to-video",
		"grok-imagine/image-to-video",
		"grok-imagine/upscale",
		"grok-imagine/extend",
		"grok-imagine-video-1-5-preview",
		"minimax-h3/text-to-video",
		"minimax-h3/image-to-video",
		"minimax-h3/reference-to-video",
		"kling-2.6/text-to-video",
		"kling-2.6/image-to-video",
		"kling/v2-5-turbo-image-to-video-pro",
		"kling/v2-5-turbo-text-to-video-pro",
		"kling/ai-avatar-standard",
		"kling/ai-avatar-pro",
		"kling/v2-1-master-image-to-video",
		"kling/v2-1-master-text-to-video",
		"kling/v2-1-pro",
		"kling/v2-1-standard",
		"kling-2.6/motion-control",
		"kling-3.0/motion-control",
		"kling-3.0/video",
		"kling-3.0-omni/text-to-video",
		"kling-3.0-omni/image-to-video",
		"kling-3.0-omni/reference-to-video",
		"kling-3.0-omni/transformation",
		"kling/v3-turbo-text-to-video",
		"kling/v3-turbo-image-to-video",
		"bytedance/seedance-2",
		"bytedance/seedance-2-fast",
		"bytedance/seedance-2-mini",
		"bytedance/seedance-1.5-pro",
		"bytedance/v1-pro-fast-image-to-video",
		"bytedance/v1-pro-image-to-video",
		"bytedance/v1-pro-text-to-video",
		"bytedance/v1-lite-image-to-video",
		"bytedance/v1-lite-text-to-video",
		"hailuo/2-3-image-to-video-pro",
		"hailuo/2-3-image-to-video-standard",
		"hailuo/02-text-to-video-pro",
		"hailuo/02-image-to-video-pro",
		"hailuo/02-text-to-video-standard",
		"hailuo/02-image-to-video-standard",
		"wan/2-2-a14b-image-to-video-turbo",
		"wan/2-2-a14b-speech-to-video-turbo",
		"wan/2-2-a14b-text-to-video-turbo",
		"wan/2-2-animate-move",
		"wan/2-2-animate-replace",
		"wan/2-6-image-to-video",
		"wan/2-6-text-to-video",
		"wan/2-6-video-to-video",
		"wan/2-6-flash-image-to-video",
		"wan/2-6-flash-video-to-video",
		"wan/2-5-image-to-video",
		"wan/2-5-text-to-video",
		"wan/2-7-text-to-video",
		"wan/2-7-image-to-video",
		"wan/2-7-videoedit",
		"wan/2-7-r2v",
		"topaz/video-upscale",
		"infinitalk/from-audio",
		"happyhorse/text-to-video",
		"happyhorse/image-to-video",
		"happyhorse/reference-to-video",
		"happyhorse/video-edit",
		"happyhorse-1-1/text-to-video",
		"happyhorse-1-1/image-to-video",
		"happyhorse-1-1/reference-to-video",
		"happyhorse-1-1/text-to-video",
		"happyhorse-1-1/image-to-video",
		"happyhorse-1-1/reference-to-video",
		"gemini-omni-video",
	}
}

func testAdminChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	if strings.TrimSpace(modelName) == "" {
		return "", errors.New("缺少模型名称")
	}
	adapter, _ := matchModelProtocol(modelGenerationTestRules, channel, modelName)
	return adapter.testModel(channel, modelName)
}

func testOpenAIChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"model": modelName,
		"messages": []map[string]string{{
			"role":    "user",
			"content": "hi",
		}},
	})
	request, err := http.NewRequest(http.MethodPost, BuildModelChannelURL(channel, "/chat/completions"), strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	request = request.WithContext(WithOpenCodeSessionSeed(request.Context(), "admin-channel-test:"+channel.ID+":"+modelName))
	ApplyModelChannelHeaders(request, channel)
	request.Header.Set("Authorization", "Bearer "+channel.APIKey)
	request.Header.Set("Content-Type", "application/json")
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return "", safeMessageError{message: "测试失败：上游接口无响应或网络不可达"}
	}
	defer response.Body.Close()
	responseBody, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		return "", readAdminChannelError(responseBody, response.StatusCode, "测试失败")
	}
	var payload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	_ = json.Unmarshal(responseBody, &payload)
	if len(payload.Choices) > 0 && strings.TrimSpace(payload.Choices[0].Message.Content) != "" {
		return payload.Choices[0].Message.Content, nil
	}
	return "ok", nil
}

func fetchGeminiAdminChannelModels(channel model.ModelChannel) ([]string, error) {
	result := []string{}
	pageToken := ""
	for {
		path := "/v1beta/models"
		if pageToken != "" {
			path += "?pageToken=" + url.QueryEscape(pageToken)
		}
		request, err := http.NewRequest(http.MethodGet, BuildGeminiChannelURL(channel, path), nil)
		if err != nil {
			return nil, err
		}
		SetModelChannelAuthHeader(request, channel)
		response, err := adminModelHTTPClient.Do(request)
		if err != nil {
			return nil, safeMessageError{message: "读取模型失败：上游接口无响应或网络不可达"}
		}
		body, _ := io.ReadAll(response.Body)
		response.Body.Close()
		if response.StatusCode >= http.StatusBadRequest {
			return nil, readAdminChannelError(body, response.StatusCode, "读取模型失败")
		}
		var payload struct {
			Models []struct {
				Name                       string   `json:"name"`
				SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
			} `json:"models"`
			NextPageToken string `json:"nextPageToken"`
		}
		if json.Unmarshal(body, &payload) != nil {
			return nil, safeMessageError{message: "读取模型失败：上游响应无法解析"}
		}
		for _, item := range payload.Models {
			name := strings.TrimPrefix(strings.TrimSpace(item.Name), "models/")
			methods := strings.Join(item.SupportedGenerationMethods, ",")
			if name != "" && !strings.Contains(strings.ToLower(name), "embed") && (strings.Contains(methods, "generateContent") || strings.Contains(methods, "predictLongRunning") || strings.HasPrefix(strings.ToLower(name), "veo-") || strings.HasPrefix(strings.ToLower(name), "imagen-")) {
				result = append(result, name)
			}
		}
		pageToken = strings.TrimSpace(payload.NextPageToken)
		if pageToken == "" {
			break
		}
	}
	seen := map[string]bool{}
	unique := result[:0]
	for _, name := range result {
		if !seen[name] {
			seen[name] = true
			unique = append(unique, name)
		}
	}
	result = unique
	sort.Strings(result)
	if len(result) == 0 {
		return nil, safeMessageError{message: "Gemini 模型列表为空"}
	}
	return result, nil
}

func testGeminiChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	lowerModel := strings.ToLower(strings.TrimSpace(modelName))
	if strings.HasPrefix(lowerModel, "veo-") || strings.Contains(lowerModel, "image") || strings.Contains(lowerModel, "tts") {
		return "模型列表与渠道配置有效；图片、视频和语音模型未执行付费生成测试。", nil
	}
	body := GeminiTextRequestBody(modelName, "hi")
	body, _ = StripGeminiModelField(body, "application/json")
	request, err := http.NewRequest(http.MethodPost, BuildGeminiChannelURL(channel, GeminiModelActionPath(modelName, "generateContent")), strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	SetModelChannelAuthHeader(request, channel)
	request.Header.Set("Content-Type", "application/json")
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return "", safeMessageError{message: "测试失败：上游接口无响应或网络不可达"}
	}
	defer response.Body.Close()
	responseBody, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		return "", readAdminChannelError(responseBody, response.StatusCode, "测试失败")
	}
	if text := GeminiResponseText(responseBody); text != "" {
		return text, nil
	}
	return "ok", nil
}

func testGLMTTSChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"model":           modelName,
		"input":           "你好，这是语音模型测试。",
		"voice":           "tongtong",
		"response_format": "wav",
		"speed":           1,
	})
	request, err := http.NewRequest(http.MethodPost, BuildModelChannelURL(channel, "/audio/speech"), strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	request = request.WithContext(WithOpenCodeSessionSeed(request.Context(), "admin-channel-test:"+channel.ID+":"+modelName))
	ApplyModelChannelHeaders(request, channel)
	request.Header.Set("Authorization", "Bearer "+channel.APIKey)
	request.Header.Set("Content-Type", "application/json")
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return "", safeMessageError{message: "测试失败：上游接口无响应或网络不可达"}
	}
	defer response.Body.Close()
	responseBody, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		return "", readAdminChannelError(responseBody, response.StatusCode, "测试失败")
	}
	if len(responseBody) == 0 {
		return "", safeMessageError{message: "测试失败：GLM-TTS 未返回音频数据"}
	}
	return "ok", nil
}

func testMiMoTTSChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	if strings.EqualFold(strings.TrimSpace(modelName), "mimo-v2.5-tts-voiceclone") {
		return "MiMo VoiceClone 需要画布连接 MP3/WAV 参考音频，后台不发送克隆样本，因此未执行上游生成测试。", nil
	}
	messages := []map[string]string{{"role": "assistant", "content": "你好，这是语音模型测试。"}}
	audio := map[string]any{"format": "wav"}
	if strings.EqualFold(strings.TrimSpace(modelName), "mimo-v2.5-tts-voicedesign") {
		messages = append([]map[string]string{{"role": "user", "content": "自然清晰的年轻女声"}}, messages...)
	} else {
		audio["voice"] = "冰糖"
	}
	body, _ := json.Marshal(map[string]any{"model": modelName, "messages": messages, "audio": audio})
	request, err := http.NewRequest(http.MethodPost, BuildModelChannelURL(channel, "/chat/completions"), strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	request = request.WithContext(WithOpenCodeSessionSeed(request.Context(), "admin-channel-test:"+channel.ID+":"+modelName))
	ApplyModelChannelHeaders(request, channel)
	request.Header.Set("Authorization", "Bearer "+channel.APIKey)
	request.Header.Set("Content-Type", "application/json")
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return "", safeMessageError{message: "测试失败：上游接口无响应或网络不可达"}
	}
	defer response.Body.Close()
	responseBody, _ := io.ReadAll(response.Body)
	if response.StatusCode >= http.StatusBadRequest {
		return "", readAdminChannelError(responseBody, response.StatusCode, "测试失败")
	}
	var payload struct {
		Choices []struct {
			Message struct {
				Audio *struct {
					Data string `json:"data"`
				} `json:"audio"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(responseBody, &payload) != nil || len(payload.Choices) == 0 || payload.Choices[0].Message.Audio == nil || strings.TrimSpace(payload.Choices[0].Message.Audio.Data) == "" {
		return "", safeMessageError{message: "测试失败：MiMo TTS 未返回音频数据"}
	}
	return "ok", nil
}

func testArkSeedanceChannelModel(channel model.ModelChannel, modelName string) (string, error) {
	if strings.TrimSpace(modelName) == "" {
		return "", errors.New("缺少模型名称")
	}
	if strings.TrimSpace(channel.BaseURL) == "" {
		return "", safeMessageError{message: "缺少接口地址"}
	}
	if strings.TrimSpace(channel.APIKey) == "" {
		return "", safeMessageError{message: "缺少 API Key"}
	}
	if !isArkAgentPlanChannel(channel) {
		return "Seedance 视频模型不会发送 /chat/completions 文本测试。已检查 Base URL、API Key 和模型名非空；未调用视频生成接口，因此未验证套餐额度或模型权限。", nil
	}
	return "Agent Plan / Seedance 视频模型配置格式已通过。后台测试不会调用视频生成接口，因此未验证 API Key、套餐额度或模型权限；请在画布中使用视频生成验证。", nil
}

func readAdminChannelError(body []byte, statusCode int, fallback string) error {
	var payload struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Msg string `json:"msg"`
	}
	if len(body) > 0 && json.Unmarshal(body, &payload) == nil {
		if payload.Error != nil && strings.TrimSpace(payload.Error.Message) != "" {
			return safeMessageError{message: payload.Error.Message}
		}
		if strings.TrimSpace(payload.Msg) != "" {
			return safeMessageError{message: payload.Msg}
		}
	}
	if statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden {
		return safeMessageError{message: fmt.Sprintf("上游接口鉴权失败（%d），请检查 API Key、套餐权限或模型权限", statusCode)}
	}
	if statusCode == http.StatusTooManyRequests {
		return safeMessageError{message: "上游接口限流或额度不足（429），请稍后重试或检查额度"}
	}
	if statusCode > 0 {
		return safeMessageError{message: fmt.Sprintf("%s：%d", fallback, statusCode)}
	}
	return safeMessageError{message: fallback}
}

type safeMessageError struct {
	message string
}

func (err safeMessageError) Error() string {
	return err.message
}

func (err safeMessageError) SafeMessage() string {
	return err.message
}

func keepPrivateStorageSecrets(settings *model.Settings, saved model.Settings) {
	for i := range settings.Private.Storage.Providers {
		current := &settings.Private.Storage.Providers[i]
		if strings.TrimSpace(current.SecretAccessKey) != "" && strings.TrimSpace(current.Password) != "" {
			continue
		}
		if provider, ok := findSavedStorageProvider(*current, saved.Private.Storage.Providers, i); ok {
			if strings.TrimSpace(current.SecretAccessKey) == "" {
				current.SecretAccessKey = provider.SecretAccessKey
			}
			if strings.TrimSpace(current.Password) == "" {
				current.Password = provider.Password
			}
		}
	}
}

func findSavedStorageProvider(provider model.StorageProvider, saved []model.StorageProvider, index int) (model.StorageProvider, bool) {
	for _, item := range saved {
		if provider.ID != "" && item.ID == provider.ID {
			return item, true
		}
		if item.Type == provider.Type && item.Name == provider.Name && item.Endpoint == provider.Endpoint && item.Bucket == provider.Bucket && (provider.Type != model.StorageProviderTypeWebDAV || item.PathPrefix == provider.PathPrefix) {
			return item, true
		}
	}
	if index >= 0 && index < len(saved) && saved[index].Type == provider.Type {
		return saved[index], true
	}
	return model.StorageProvider{}, false
}

func validateEnabledStorageProviderTypes(providers []model.StorageProvider) error {
	enabledType := ""
	for _, provider := range providers {
		if provider.Type != model.StorageProviderTypeS3 && provider.Type != model.StorageProviderTypeWebDAV {
			return safeMessageError{message: "存储类型不支持"}
		}
		if !provider.Enabled {
			continue
		}
		if enabledType == "" {
			enabledType = provider.Type
			continue
		}
		if enabledType != provider.Type {
			return safeMessageError{message: "S3/R2 与 WebDAV 不能同时启用"}
		}
	}
	return nil
}

func normalizePrivateStorageSetting(setting model.PrivateStorageSetting) model.PrivateStorageSetting {
	if setting.Mode == "" {
		setting.Mode = "local_indexeddb"
		setting.AllowUserGlobalProvider = true
	}
	if setting.CapacityLimitBytes <= 0 {
		setting.CapacityLimitBytes = 9 * 1024 * 1024 * 1024
	}
	setting.CapacityCheck = normalizeStorageCapacityCheckSetting(setting.CapacityCheck)
	if setting.Providers == nil {
		setting.Providers = []model.StorageProvider{}
	}
	for i := range setting.Providers {
		setting.Providers[i] = normalizeStorageProvider(setting.Providers[i])
	}
	return setting
}

func normalizeStorageCapacityCheckSetting(setting model.StorageCapacityCheckSetting) model.StorageCapacityCheckSetting {
	if setting.Cron == "" {
		setting.Cron = "0 */6 * * *"
	}
	if setting.Enabled == nil {
		enabled := false
		setting.Enabled = &enabled
	}
	return setting
}

func normalizeStorageProvider(provider model.StorageProvider) model.StorageProvider {
	provider.Name = strings.TrimSpace(provider.Name)
	provider.Type = strings.ToLower(strings.TrimSpace(provider.Type))
	if provider.Type == "" {
		provider.Type = model.StorageProviderTypeS3
	}
	provider.Endpoint = strings.TrimRight(strings.TrimSpace(provider.Endpoint), "/")
	provider.Bucket = strings.TrimSpace(provider.Bucket)
	provider.AccessKeyID = strings.TrimSpace(provider.AccessKeyID)
	if provider.Type == model.StorageProviderTypeWebDAV {
		provider.PathPrefix = strings.Trim(strings.TrimSpace(provider.PathPrefix), "/")
		if provider.PathPrefix == "" {
			provider.PathPrefix = "canvas"
		}
	}
	provider.Username = strings.TrimSpace(provider.Username)
	if provider.Type == model.StorageProviderTypeS3 && provider.Region == "" {
		provider.Region = "auto"
	}
	if provider.ID == "" {
		provider.ID = stableStorageProviderID(provider)
	}
	if provider.Weight <= 0 {
		provider.Weight = 1
	}
	return provider
}

func stableStorageProviderID(provider model.StorageProvider) string {
	webDAVPath := ""
	if provider.Type == model.StorageProviderTypeWebDAV {
		webDAVPath = provider.PathPrefix
	}
	return "storage-" + providerSecureHash([]string{provider.OwnerUserID, provider.Type, provider.Name, provider.Endpoint, provider.Bucket, webDAVPath})
}

func stableModelChannelID(channel model.ModelChannel) string {
	return "channel-" + providerSecureHash([]string{channel.Name, channel.BaseURL})
}

func providerSecureHash(parts []string) string {
	sum := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return hex.EncodeToString(sum[:])[:16]
}

func modelChannelsForModel(channels []model.ModelChannel, modelName string) []model.ModelChannel {
	result := []model.ModelChannel{}
	for _, channel := range channels {
		if isWorkflowChannelProtocol(channel.Protocol) {
			continue
		}
		if !channel.Enabled || channel.BaseURL == "" || channel.APIKey == "" {
			continue
		}
		for _, item := range channel.Models {
			if strings.TrimSpace(item) == modelName {
				result = append(result, channel)
				break
			}
		}
	}
	return result
}

func workflowInputSummary(entry model.WorkflowEntry) model.WorkflowInputs {
	var summary model.WorkflowInputs
	promptDefault := false
	for _, field := range entry.Fields {
		if field.Enabled != nil && !*field.Enabled {
			continue
		}
		source := strings.TrimSpace(field.Source)
		if source == "" && field.BindPrompt {
			source = "prompt"
		}
		switch source {
		case "prompt":
			summary.Prompt = true
			if field.Required {
				summary.PromptRequired = true
			}
			if !workflowValueEmpty(firstWorkflowValue(field.FieldValue, field.Value, field.DefaultValue, field.Default)) {
				promptDefault = true
			}
		case "mask":
			summary.Mask = true
			if field.Required {
				summary.MaskRequired = true
			}
		case "aspectRatio":
			summary.AspectRatio = true
		case "referenceImage":
			slots := field.ImageOrder
			if slots <= 0 {
				slots = field.SourceIndex + 1
			}
			if slots > summary.ImageSlots {
				summary.ImageSlots = slots
			}
		}
	}
	if summary.Prompt && !promptDefault {
		summary.PromptRequired = true
	}
	summary.Scale = workflowScaleInput(entry)
	summary.Toggle = workflowToggleInput(entry)
	return summary
}

// workflowToggleInput 找被 Switch 节点控制的布尔字段，暴露成用户可切换的开关。
// 典型结构：PrimitiveBoolean.value -> ComfySwitchNode.switch，switch 的两个分支走不同预处理路径。
func workflowToggleInput(entry model.WorkflowEntry) *model.WorkflowToggleInput {
	for _, rawNode := range entry.WorkflowJSON {
		node, ok := rawNode.(map[string]any)
		if !ok {
			continue
		}
		classType, _ := node["class_type"].(string)
		if !strings.Contains(strings.ToLower(classType), "switch") {
			continue
		}
		inputs, _ := node["inputs"].(map[string]any)
		link, _ := inputs["switch"].([]any)
		if len(link) < 1 {
			continue
		}
		nodeID, _ := link[0].(string)
		if nodeID == "" {
			continue
		}
		for _, field := range entry.Fields {
			if field.NodeID != nodeID || (field.Enabled != nil && !*field.Enabled) || strings.TrimSpace(field.Source) != "" || strings.ToUpper(strings.TrimSpace(field.FieldType)) != "BOOLEAN" {
				continue
			}
			defaultValue := workflowToggleDefault(field)
			return &model.WorkflowToggleInput{NodeID: nodeID, FieldName: field.FieldName, Default: defaultValue, Label: workflowToggleLabel(inputs, entry, field)}
		}
	}
	return nil
}

// workflowToggleDefault 从布尔字段取默认值。
func workflowToggleDefault(field model.WorkflowFieldMapping) bool {
	switch raw := firstWorkflowValue(field.FieldValue, field.Value, field.DefaultValue, field.Default).(type) {
	case bool:
		return raw
	case string:
		return strings.EqualFold(strings.TrimSpace(raw), "true")
	}
	return false
}

// workflowToggleLabel 用 on_true 分支指向的节点推导开关标签。
// 开关值直接绑定布尔字段原值，所以标签要描述 True 对应的那条分支，避免语义颠倒。
func workflowToggleLabel(switchInputs map[string]any, entry model.WorkflowEntry, field model.WorkflowFieldMapping) string {
	link, _ := switchInputs["on_true"].([]any)
	if len(link) >= 1 {
		nodeID, _ := link[0].(string)
		branchNode, _ := entry.WorkflowJSON[nodeID].(map[string]any)
		classType, _ := branchNode["class_type"].(string)
		key := strings.ToLower(classType)
		if strings.Contains(key, "loadimage") || strings.Contains(key, "image") {
			return "使用原图"
		}
		if strings.Contains(key, "resize") || strings.Contains(key, "scale") {
			return "预处理缩放"
		}
	}
	if strings.TrimSpace(field.Label) != "" {
		return field.Label
	}
	return field.FieldName
}

func workflowScaleInput(entry model.WorkflowEntry) *model.WorkflowScaleInput {
	// 第一种：upscale 节点把倍数作为链接指向某个整数节点（upscale -> 整数节点）。
	for _, rawNode := range entry.WorkflowJSON {
		node, ok := rawNode.(map[string]any)
		if !ok {
			continue
		}
		classType, _ := node["class_type"].(string)
		if !strings.Contains(strings.ToLower(classType), "upscale") {
			continue
		}
		inputs, _ := node["inputs"].(map[string]any)
		link, _ := inputs["upscale"].([]any)
		if len(link) < 1 {
			continue
		}
		nodeID, _ := link[0].(string)
		if nodeID == "" {
			continue
		}
		for _, field := range entry.Fields {
			if field.NodeID != nodeID || (field.Enabled != nil && !*field.Enabled) || strings.TrimSpace(field.Source) != "" || field.FieldName != "value" {
				continue
			}
			return &model.WorkflowScaleInput{NodeID: field.NodeID, FieldName: field.FieldName, Default: workflowScaleDefault(field), Options: workflowScaleOptions(field)}
		}
	}
	// 第二种：倍数直接写在 upscale 节点自己的输入里（如 upscale_factor = "x4" 这类 TEXT 字段）。
	// 这种字段是节点内固定值，不走链接，需要单独识别才能弹出倍数选择。
	for nodeID, rawNode := range entry.WorkflowJSON {
		node, ok := rawNode.(map[string]any)
		if !ok {
			continue
		}
		classType, _ := node["class_type"].(string)
		if !strings.Contains(strings.ToLower(classType), "upscale") {
			continue
		}
		inputs, _ := node["inputs"].(map[string]any)
		for fieldName, rawValue := range inputs {
			key := strings.ToLower(strings.TrimSpace(fieldName))
			if !workflowScaleFieldNames[key] {
				continue
			}
			for _, field := range entry.Fields {
				if field.NodeID != nodeID || field.FieldName != fieldName || (field.Enabled != nil && !*field.Enabled) || strings.TrimSpace(field.Source) != "" {
					continue
				}
				defaultValue, options := workflowScaleValues(rawValue, field)
				return &model.WorkflowScaleInput{NodeID: nodeID, FieldName: fieldName, Default: defaultValue, Options: options}
			}
		}
	}
	return nil
}

// workflowScaleFieldNames 放大节点里表示倍率的字段名。
var workflowScaleFieldNames = map[string]bool{
	"upscale_factor": true, "upscale_by": true, "scale_factor": true, "scale_by": true, "factor": true,
}

// workflowScaleDefault 从整数字段取倍数默认值，无效时回退 2。
func workflowScaleDefault(field model.WorkflowFieldMapping) int {
	value := 2
	switch raw := firstWorkflowValue(field.FieldValue, field.Value, field.DefaultValue, field.Default).(type) {
	case float64:
		value = int(raw)
	case int:
		value = raw
	case string:
		if parsed, err := strconv.Atoi(strings.TrimPrefix(strings.TrimSpace(raw), "x")); err == nil {
			value = parsed
		}
	}
	if value <= 0 {
		value = 2
	}
	return value
}

// workflowScaleOptions 从字段选项里提取倍率下拉值，如 "x1"/"x2"/"x4" 或数字。
func workflowScaleOptions(field model.WorkflowFieldMapping) []string {
	var options []string
	for _, raw := range field.Options {
		switch value := raw.(type) {
		case string:
			options = append(options, value)
		case map[string]any:
			if label, ok := value["label"]; ok {
				options = append(options, fmt.Sprint(label))
			} else if item, ok := value["value"]; ok {
				options = append(options, fmt.Sprint(item))
			}
		default:
			options = append(options, fmt.Sprint(raw))
		}
	}
	return options
}

// workflowScaleValues 从节点内固定值推导倍数默认值与下拉选项；"x4" 保留 x 前缀回写格式。
func workflowScaleValues(rawValue any, field model.WorkflowFieldMapping) (int, []string) {
	if options := workflowScaleOptions(field); len(options) > 0 {
		text := strings.TrimSpace(fmt.Sprint(rawValue))
		defaultValue := 2
		if parsed, err := strconv.Atoi(strings.TrimPrefix(text, "x")); err == nil && parsed > 0 {
			defaultValue = parsed
		}
		return defaultValue, options
	}
	text := strings.TrimSpace(fmt.Sprint(rawValue))
	prefix := ""
	parsedText := text
	if strings.HasPrefix(strings.ToLower(text), "x") {
		prefix = "x"
		parsedText = text[1:]
	}
	value, err := strconv.Atoi(parsedText)
	if err != nil || value <= 0 {
		value = 2
	}
	// 字段没有真实选项时的兜底：x 前缀倍数用常见超分档位 x1/x2/x4，
	// 不臆造多余档位，否则所选值不在节点实际选项里会被 ComfyUI 校验拒绝。
	base := []int{1, 2, 4}
	if value != 1 && value != 2 && value != 4 {
		base = append(base, value)
	}
	options := make([]string, 0, len(base))
	for _, item := range base {
		options = append(options, fmt.Sprintf("%s%d", prefix, item))
	}
	return value, options
}

func publicChannelInfos(channels []model.ModelChannel, availableModels, availableWorkflows []string) []model.PublicModelChannelInfo {
	result := []model.PublicModelChannelInfo{}
	allowed := map[string]bool{}
	for _, name := range availableWorkflows {
		allowed[name] = true
	}
	for _, channel := range channels {
		if isWorkflowChannelProtocol(channel.Protocol) {
			workflows := []model.WorkflowSummary{}
			for _, entry := range channel.Workflows {
				if !entry.Enabled || entry.Provider != channel.Protocol || (len(availableWorkflows) > 0 && !allowed[workflowBillingName(WorkflowRef{Scope: "system", ChannelID: channel.ID, Kind: entry.Kind, WorkflowID: entry.WorkflowID})]) {
					continue
				}
				workflows = append(workflows, model.WorkflowSummary{
					Provider: entry.Provider, Kind: entry.Kind, WorkflowID: entry.WorkflowID,
					Title: entry.Title, ShortName: entry.ShortName, SortOrder: entry.SortOrder, Capability: entry.Capability, Enabled: true,
					Inputs: workflowInputSummary(entry),
				})
			}
			if len(workflows) > 0 {
				result = append(result, model.PublicModelChannelInfo{
					ID: channel.ID, Protocol: channel.Protocol, Name: channel.Name,
					Models: []string{}, Workflows: workflows,
				})
			}
			continue
		}
		if !channel.Enabled || channel.BaseURL == "" || len(channel.Models) == 0 {
			continue
		}
		models := append([]string{}, channel.Models...)
		if len(availableModels) > 0 {
			models = filterEnabledModels(models, availableModels)
			if len(models) == 0 {
				continue
			}
		}
		modelCapabilities := map[string]string{}
		for _, name := range models {
			if capability, ok := channel.ModelCapabilities[name]; ok {
				modelCapabilities[name] = capability
			}
		}
		translated, _ := ParameterTranslationModels(channel.ParameterTranslation)
		translated = filterEnabledModels(translated, models)
		result = append(result, model.PublicModelChannelInfo{
			ParameterTranslationModels: translated,
			ID:                         channel.ID,
			Protocol:                   channel.Protocol,
			Name:                       channel.Name,
			BaseURL:                    channel.BaseURL,
			Models:                     models,
			Weight:                     channel.Weight,
			Timeout:                    channel.Timeout,
			Enabled:                    channel.Enabled,
			Remark:                     channel.Remark,
			CostProvider:               channel.CostProvider,

			ModelCapabilities: modelCapabilities,
		})
	}
	return result
}

func collectChannelModels(channels []model.ModelChannel) []string {
	seen := map[string]bool{}
	result := []string{}
	for _, channel := range channels {
		if !channel.Enabled || channel.BaseURL == "" {
			continue
		}
		for _, item := range channel.Models {
			modelName := strings.TrimSpace(item)
			if modelName == "" || seen[modelName] {
				continue
			}
			seen[modelName] = true
			result = append(result, modelName)
		}
	}
	sort.Strings(result)
	return result
}
