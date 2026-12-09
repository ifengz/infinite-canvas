package service

import (
	"context"
	"crypto/sha1"
	"fmt"
	"net/http"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

const (
	// defaultChannelUserAgent 渠道请求默认 UA，避免使用 Go 默认的 Go-http-client。
	defaultChannelUserAgent = "InfiniteCanvas/1.0"
	openCodeSessionHeader   = "x-opencode-session"
	openCodeHostKeyword     = "opencode.ai"
)

type openCodeSessionContextKey struct{}

// WithOpenCodeSessionSeed 往请求上下文写入会话种子，用于生成稳定的 x-opencode-session。
func WithOpenCodeSessionSeed(ctx context.Context, seed string) context.Context {
	if ctx == nil || strings.TrimSpace(seed) == "" {
		return ctx
	}
	return context.WithValue(ctx, openCodeSessionContextKey{}, seed)
}

// IsOpenCodeChannel 判断渠道是否指向 OpenCode（Go / Zen 网关）。
func IsOpenCodeChannel(channel model.ModelChannel) bool {
	return strings.Contains(strings.ToLower(strings.TrimSpace(channel.BaseURL)), openCodeHostKeyword)
}

// StableSessionID 由种子生成稳定的 UUID 形态会话 ID，同一会话的多次请求保持一致。
func StableSessionID(seed string) string {
	sum := sha1.Sum([]byte("infinite-canvas-opencode-session:" + strings.TrimSpace(seed)))
	b := sum[:16]
	b[6] = (b[6] & 0x0f) | 0x50
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// ApplyModelChannelHeaders 追加渠道自定义请求头，并为 OpenCode 渠道补 User-Agent 与 x-opencode-session。
// 调用方需在设置鉴权头之前调用，保证渠道 Key（含轮换 Key）不会被自定义头覆盖。
func ApplyModelChannelHeaders(request *http.Request, channel model.ModelChannel) {
	if request == nil {
		return
	}
	for name, value := range channel.Headers {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		request.Header.Set(name, strings.TrimSpace(value))
	}
	if !IsOpenCodeChannel(channel) {
		return
	}
	if strings.TrimSpace(request.Header.Get("User-Agent")) == "" {
		request.Header.Set("User-Agent", defaultChannelUserAgent)
	}
	if strings.TrimSpace(request.Header.Get(openCodeSessionHeader)) != "" {
		return
	}
	// OpenCode 要求一次会话一个稳定 ID。这里拿不到会话标识，退化为「用户+模型」稳定 ID，
	// 保证同一用户的请求不会每次换 ID（缓存/路由仍可用）。
	seed := ""
	if request.Context() != nil {
		seed, _ = request.Context().Value(openCodeSessionContextKey{}).(string)
	}
	if strings.TrimSpace(seed) == "" {
		seed = strings.TrimSpace(channel.ID) + ":" + strings.TrimSpace(channel.Name) + ":" + channel.BaseURL
	}
	request.Header.Set(openCodeSessionHeader, StableSessionID(seed))
}
