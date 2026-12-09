package service

import (
	"context"
	"net/http"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestApplyModelChannelHeadersAddsCustomHeadersAndSession(t *testing.T) {
	channel := model.ModelChannel{
		ID:      "c1",
		Name:    "opencode-go",
		BaseURL: "https://opencode.ai/inference/go/v1",
		Headers: map[string]string{"HTTP-Referer": "https://canvas.test", " x-custom ": " value "},
	}
	request, _ := http.NewRequest(http.MethodPost, "https://opencode.ai/inference/go/v1/chat/completions", nil)

	ApplyModelChannelHeaders(request, channel)

	if got := request.Header.Get("User-Agent"); got != defaultChannelUserAgent {
		t.Fatalf("User-Agent = %q, want %q", got, defaultChannelUserAgent)
	}
	if got := request.Header.Get("HTTP-Referer"); got != "https://canvas.test" {
		t.Fatalf("HTTP-Referer = %q", got)
	}
	if got := request.Header.Get("x-custom"); got != "value" {
		t.Fatalf("x-custom = %q, want trimmed value", got)
	}
	if got := request.Header.Get(openCodeSessionHeader); len(got) != 36 {
		t.Fatalf("%s = %q, want uuid", openCodeSessionHeader, got)
	}
}

func TestApplyModelChannelHeadersKeepsExplicitSession(t *testing.T) {
	channel := model.ModelChannel{BaseURL: "https://opencode.ai/inference/go/v1", Headers: map[string]string{openCodeSessionHeader: "fixed-session"}}
	request, _ := http.NewRequest(http.MethodPost, "https://opencode.ai/inference/go/v1/chat/completions", nil)

	ApplyModelChannelHeaders(request, channel)

	if got := request.Header.Get(openCodeSessionHeader); got != "fixed-session" {
		t.Fatalf("%s = %q, want fixed-session", openCodeSessionHeader, got)
	}
}

func TestApplyModelChannelHeadersSkipsSessionForOtherHosts(t *testing.T) {
	channel := model.ModelChannel{BaseURL: "https://api.openai.com"}
	request, _ := http.NewRequest(http.MethodPost, "https://api.openai.com/v1/chat/completions", nil)

	ApplyModelChannelHeaders(request, channel)

	if got := request.Header.Get(openCodeSessionHeader); got != "" {
		t.Fatalf("%s = %q, want empty", openCodeSessionHeader, got)
	}
	if got := request.Header.Get("User-Agent"); got != "" {
		t.Fatalf("User-Agent = %q, want untouched for non-OpenCode channels", got)
	}
}

func TestCustomAuthorizationHeaderDoesNotOverrideChannelKey(t *testing.T) {
	channel := model.ModelChannel{
		Protocol: "openai",
		APIKey:   "sk-real",
		BaseURL:  "https://opencode.ai/inference/go/v1",
		Headers:  map[string]string{"Authorization": "Bearer sk-hijack"},
	}
	request, _ := http.NewRequest(http.MethodPost, "https://opencode.ai/inference/go/v1/chat/completions", nil)

	SetModelChannelAuthHeader(request, channel)

	if got := request.Header.Get("Authorization"); got != "Bearer sk-real" {
		t.Fatalf("Authorization = %q, want channel key to win", got)
	}
}

func TestOpenCodeSessionStableForSameSeed(t *testing.T) {
	channel := model.ModelChannel{ID: "c1", BaseURL: "https://opencode.ai/inference/go/v1"}
	build := func(seed string) string {
		ctx := WithOpenCodeSessionSeed(context.Background(), seed)
		request, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://opencode.ai/inference/go/v1/chat/completions", nil)
		ApplyModelChannelHeaders(request, channel)
		return request.Header.Get(openCodeSessionHeader)
	}

	first := build("user-1:gpt-5.5")
	if again := build("user-1:gpt-5.5"); again != first {
		t.Fatalf("same seed produced %q and %q", first, again)
	}
	if other := build("user-2:gpt-5.5"); other == first {
		t.Fatalf("different seeds produced identical session %q", first)
	}
}

func TestSetModelChannelAuthHeaderAppliesChannelHeaders(t *testing.T) {
	channel := model.ModelChannel{
		Protocol: "openai",
		APIKey:   "sk-test",
		BaseURL:  "https://opencode.ai/inference/go/v1",
		Headers:  map[string]string{"x-custom": "1"},
	}
	request, _ := http.NewRequest(http.MethodPost, "https://opencode.ai/inference/go/v1/chat/completions", nil)

	SetModelChannelAuthHeader(request, channel)

	if got := request.Header.Get("Authorization"); got != "Bearer sk-test" {
		t.Fatalf("Authorization = %q", got)
	}
	if got := request.Header.Get("x-custom"); got != "1" {
		t.Fatalf("x-custom = %q", got)
	}
	if got := request.Header.Get(openCodeSessionHeader); got == "" {
		t.Fatalf("%s missing", openCodeSessionHeader)
	}
}
