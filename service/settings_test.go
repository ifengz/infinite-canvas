package service

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestSettingsChangeChecksOnlyEditedSection(t *testing.T) {
	initial := normalizeSettings(model.Settings{})
	page, err := adminSnapshot(initial)
	if err != nil {
		t.Fatal(err)
	}
	edit := initial.Public
	edit.ModelChannel.PromptThinkingEnabled = true
	change := SettingsChange{Public: &edit, PublicVersion: page.PublicVersion}
	current, err := change.apply(initial)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := change.apply(current); err == nil {
		t.Fatal("stale public edit accepted")
	}
	channels := SettingsChange{Channels: []model.ModelChannel{}, PrivateVersion: page.PrivateVersion}
	updated, err := channels.apply(current)
	if err != nil || !updated.Public.ModelChannel.PromptThinkingEnabled {
		t.Fatal("channel save lost the public edit", err)
	}
}

func TestApplyModelCapabilities(t *testing.T) {
	channel := model.ModelChannel{Models: []string{"one", "two"}}
	changes := map[string]ModelCapabilityChange{"one": {Before: "auto", After: "video"}}
	for _, want := range []bool{true, false} {
		changed, err := applyModelCapabilities(&channel, changes)
		if err != nil || changed != want || channel.ModelCapabilities["one"] != "video" {
			t.Fatalf("save or replay: changed=%v err=%v capabilities=%v", changed, err, channel.ModelCapabilities)
		}
	}
	for _, invalid := range []map[string]ModelCapabilityChange{
		{"one": {Before: "auto", After: "image"}},
		{"missing": {Before: "auto", After: "text"}},
		{"two": {Before: "auto", After: "other"}},
		{"one": {Before: "video"}},
	} {
		if _, err := applyModelCapabilities(&channel, invalid); err == nil {
			t.Fatalf("accepted invalid change: %v", invalid)
		}
	}
	changed, err := applyModelCapabilities(&channel, map[string]ModelCapabilityChange{
		"one": {Before: "video", After: "auto"},
		"two": {Before: "auto", After: "audio"},
	})
	if err != nil || !changed || !reflect.DeepEqual(channel.ModelCapabilities, map[string]string{"two": "audio"}) {
		t.Fatalf("reset and edit: changed=%v err=%v capabilities=%v", changed, err, channel.ModelCapabilities)
	}
}

func TestFetchAdminChannelModelsParsesOpenAIModels(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"z-model"},{"id":"a-model"},{"id":""}]}`))
	}))
	defer server.Close()

	models, err := fetchAdminChannelModels(model.ModelChannel{
		BaseURL: server.URL,
		APIKey:  "test-key",
	})
	if err != nil {
		t.Fatalf("fetchAdminChannelModels returned error: %v", err)
	}
	if want := []string{"a-model", "z-model"}; !reflect.DeepEqual(models, want) {
		t.Fatalf("models = %#v, want %#v", models, want)
	}
}

func TestFetchAdminChannelModelsReportsArkPlanModelsUnsupported(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/plan/v3/models" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		http.NotFound(w, r)
	}))
	defer server.Close()

	_, err := fetchAdminChannelModels(model.ModelChannel{
		Protocol: "ark",
		BaseURL:  server.URL + "/api/plan/v3/contents/generations/tasks",
		APIKey:   "test-key",
	})
	if err == nil {
		t.Fatal("expected unsupported /models error")
	}
	if !strings.Contains(err.Error(), "Agent Plan 未提供 OpenAI /models") {
		t.Fatalf("error = %q", err.Error())
	}
}

func TestBuildModelChannelURLNormalizesArkPlanTaskPath(t *testing.T) {
	got := BuildModelChannelURL(model.ModelChannel{BaseURL: "https://ark.cn-beijing.volces.com/api/plan/v3/contents/generations/tasks?debug=1"}, "/models")
	want := "https://ark.cn-beijing.volces.com/api/plan/v3/models"
	if got != want {
		t.Fatalf("BuildModelChannelURL = %q, want %q", got, want)
	}
}

func TestBuildModelChannelURLZhipuV4(t *testing.T) {
	tests := []struct {
		baseURL string
		path    string
		want    string
	}{
		{"https://open.bigmodel.cn/api/paas/v4", "/chat/completions", "https://open.bigmodel.cn/api/paas/v4/chat/completions"},
		{"https://open.bigmodel.cn/api/paas/v4/", "/models", "https://open.bigmodel.cn/api/paas/v4/models"},
		{"https://open.bigmodel.cn/api/paas/v4", "/images/generations", "https://open.bigmodel.cn/api/paas/v4/images/generations"},
		{"https://ark.cn-beijing.volces.com/api/plan/v3", "/chat/completions", "https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions"},
		{"https://api.openai.com", "/chat/completions", "https://api.openai.com/v1/chat/completions"},
	}
	for _, tt := range tests {
		got := BuildModelChannelURL(model.ModelChannel{BaseURL: tt.baseURL}, tt.path)
		if got != tt.want {
			t.Fatalf("BuildModelChannelURL(%q, %q) = %q, want %q", tt.baseURL, tt.path, got, tt.want)
		}
	}
}

func TestNormalizePublicSettingOptionalModelDefaults(t *testing.T) {
	channels := []model.ModelChannel{
		{ID: "opencode", Enabled: true, Protocol: "openai", Models: []string{"deepseek-v4.1-flash", "gpt-6.1-terra", "tts-1", "my-synth", "vocal-clone"}, ModelCapabilities: map[string]string{"my-synth": "audio"}},
		{ID: "off", Enabled: false, Protocol: "openai", Models: []string{"disabled-text"}},
	}
	setting := model.PublicSetting{ModelChannel: model.PublicModelChannelSetting{
		AvailableModels:           []string{"deepseek-v4.1-flash", "gpt-6.1-terra", "my-synth", "vocal-clone"},
		DefaultAgentModel:         "deepseek-v4.1-flash",
		DefaultAgentFallbackModel: "tts-1",
		DefaultPromptModel:        "disabled-text",
		DefaultAudioModel:         "my-synth",
	}}
	got := normalizePublicSettingWithChannels(setting, channels).ModelChannel
	if got.DefaultAgentModel != "deepseek-v4.1-flash" || got.DefaultAudioModel != "my-synth" {
		t.Fatalf("valid optional defaults changed: %+v", got)
	}
	// 音频模型不能当助手文本模型；已下线渠道或未发布进可用模型的模型不能留作默认值；词表与前端一致识别 vocal-clone
	if got.DefaultAgentFallbackModel != "" || got.DefaultPromptModel != "" {
		t.Fatalf("audio or unavailable model default should clear: %+v", got)
	}
	if !isAudioModelName("vocal-clone") || isTextModelName("vocal-clone") {
		t.Fatal("vocal-clone must be classified as audio")
	}
	unpublished := setting.ModelChannel
	unpublished.DefaultAudioModel = "tts-1"
	unpublished.AvailableModels = []string{"deepseek-v4.1-flash"}
	if cleared := normalizePublicSettingWithChannels(model.PublicSetting{ModelChannel: unpublished}, channels).ModelChannel; cleared.DefaultAudioModel != "" {
		t.Fatalf("model outside availableModels should clear, got %q", cleared.DefaultAudioModel)
	}
	vision := setting.ModelChannel
	vision.VisionModels = []string{"deepseek-v4.1-flash", "disabled-text", "missing"}
	if got := normalizePublicSettingWithChannels(model.PublicSetting{ModelChannel: vision}, channels).ModelChannel.VisionModels; !reflect.DeepEqual(got, []string{"deepseek-v4.1-flash"}) {
		t.Fatalf("visionModels should keep enabled channel models only, got %v", got)
	}
	if got := normalizePublicSettingWithChannels(model.PublicSetting{}, channels).ModelChannel.VisionModels; got == nil || len(got) != 0 {
		t.Fatalf("visionModels should default to empty slice, got %#v", got)
	}
}

func TestDesignerImageModel(t *testing.T) {
	channels := []model.ModelChannel{
		{Enabled: true, Models: []string{"deepseek-chat", "tts-1", "gpt-image-2", "nano-banana-3", "custom", "image-video"}, ModelCapabilities: map[string]string{"custom": "image", "image-video": "video"}},
		{Enabled: false, Models: []string{"disabled-image"}},
	}
	for _, name := range []string{"", "deepseek-chat", "tts-1", "image-video", "disabled-image", "gpt-image-2", "custom", "nano-banana-3"} {
		var setting model.PublicSetting
		setting.ModelChannel.DefaultAgentImageModel = name
		want := ""
		if name == "gpt-image-2" || name == "custom" || name == "nano-banana-3" {
			want = name
		}
		if got := normalizePublicSettingWithChannels(setting, channels).ModelChannel.DefaultAgentImageModel; got != want {
			t.Errorf("designer image model %q: got %q, want %q", name, got, want)
		}
	}
}

func TestNormalizePublicSettingKeepsDefaultLayerModel(t *testing.T) {
	channel := model.ModelChannel{ID: "relaycore", Enabled: true, Protocol: "openai", Models: []string{"gemini-nano-banana-3"}}
	setting := model.PublicSetting{ModelChannel: model.PublicModelChannelSetting{DefaultLayerModel: "gemini-nano-banana-3"}}
	// 可用模型为空（未发布模型）时保存不应清空后台选的拆层模型
	if got := normalizePublicSettingWithChannels(setting, []model.ModelChannel{channel}).ModelChannel.DefaultLayerModel; got != "gemini-nano-banana-3" {
		t.Fatalf("defaultLayerModel = %q, want kept", got)
	}
	// 渠道里没有该模型时清空
	other := model.ModelChannel{ID: "other", Enabled: true, Protocol: "openai", Models: []string{"gpt-image-1"}}
	if got := normalizePublicSettingWithChannels(setting, []model.ModelChannel{other}).ModelChannel.DefaultLayerModel; got != "" {
		t.Fatalf("defaultLayerModel = %q, want empty", got)
	}
	// 不是拆层模型时清空
	bad := model.PublicSetting{ModelChannel: model.PublicModelChannelSetting{DefaultLayerModel: "gpt-image-1"}}
	if got := normalizePublicSettingWithChannels(bad, []model.ModelChannel{other}).ModelChannel.DefaultLayerModel; got != "" {
		t.Fatalf("defaultLayerModel = %q, want empty", got)
	}
}
