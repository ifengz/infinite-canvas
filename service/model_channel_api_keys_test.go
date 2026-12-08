package service

import (
	"slices"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestPickModelChannelAPIKey(t *testing.T) {
	cases := []struct {
		name    string
		channel model.ModelChannel
		pool    []string
	}{
		{
			name:    "no extra keys returns main key",
			channel: model.ModelChannel{APIKey: "main"},
			pool:    []string{"main"},
		},
		{
			name:    "extra keys join the pool",
			channel: model.ModelChannel{APIKey: "main", APIKeys: []string{"extra1", "extra2"}},
			pool:    []string{"main", "extra1", "extra2"},
		},
		{
			name:    "blank keys are skipped",
			channel: model.ModelChannel{APIKey: "main", APIKeys: []string{"  ", "", "extra"}},
			pool:    []string{"main", "extra"},
		},
		{
			name:    "no keys at all returns empty",
			channel: model.ModelChannel{},
			pool:    []string{""},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for range 20 {
				got := PickModelChannelAPIKey(tc.channel)
				if !slices.Contains(tc.pool, got) {
					t.Fatalf("picked key %q, want one of %v", got, tc.pool)
				}
			}
		})
	}
}

func TestMaskAPIKey(t *testing.T) {
	cases := []struct {
		key  string
		want string
	}{
		{key: "", want: ""},
		{key: "  ", want: ""},
		{key: "short", want: "***"},
		{key: "12345678", want: "***"},
		{key: "sk-abcdefghijklmn", want: "sk-a***klmn"},
		{key: "  sk-abcdefghijklmn  ", want: "sk-a***klmn"},
	}
	for _, tc := range cases {
		if got := MaskAPIKey(tc.key); got != tc.want {
			t.Fatalf("MaskAPIKey(%q) = %q, want %q", tc.key, got, tc.want)
		}
	}
}

func TestKeepPrivateAPIKeysKeepsExtraKeysWhenBlank(t *testing.T) {
	saved := model.Settings{}
	saved.Private.Channels = []model.ModelChannel{
		{ID: "c1", Name: "channel", BaseURL: "https://api.example.com", APIKey: "old-main", APIKeys: []string{"old-extra1", "old-extra2"}},
	}

	// 只改了备注：主 Key 和额外 Key 都留空，应沿用已保存值。
	incoming := model.Settings{}
	incoming.Private.Channels = []model.ModelChannel{
		{ID: "c1", Name: "channel", BaseURL: "https://api.example.com", Remark: "renamed"},
	}
	keepPrivateAPIKeys(&incoming, saved)

	got := incoming.Private.Channels[0]
	if got.APIKey != "old-main" {
		t.Fatalf("main key = %q, want old-main", got.APIKey)
	}
	if !slices.Equal(got.APIKeys, []string{"old-extra1", "old-extra2"}) {
		t.Fatalf("extra keys = %v, want [old-extra1 old-extra2]", got.APIKeys)
	}
}

func TestKeepPrivateAPIKeysUsesNewExtraKeys(t *testing.T) {
	saved := model.Settings{}
	saved.Private.Channels = []model.ModelChannel{
		{ID: "c1", Name: "channel", BaseURL: "https://api.example.com", APIKey: "old-main", APIKeys: []string{"old-extra"}},
	}

	incoming := model.Settings{}
	incoming.Private.Channels = []model.ModelChannel{
		{ID: "c1", Name: "channel", BaseURL: "https://api.example.com", APIKey: "new-main", APIKeys: []string{"new-extra"}},
	}
	keepPrivateAPIKeys(&incoming, saved)

	got := incoming.Private.Channels[0]
	if got.APIKey != "new-main" || !slices.Equal(got.APIKeys, []string{"new-extra"}) {
		t.Fatalf("keys = %q / %v, want new-main / [new-extra]", got.APIKey, got.APIKeys)
	}
}
