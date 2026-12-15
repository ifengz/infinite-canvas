package service

import "testing"

func TestComfyShortName(t *testing.T) {
	cases := map[string]string{
		"千问图像2.1++Turbo_移除+_+局部重绘":      "移除+局部重绘",
		"千问图像2.1-Turbo-提示词优化版":        "提示词优化",
		"千问图像2.1-去水印":               "去水印",
		"ACE-Step1.5 纯音乐（精简版）":        "纯音乐",
		"VOSR2-高清放大-皮肤质感增强":         "高清放大-皮肤质感",
	}
	for input, want := range cases {
		if got := comfyShortName(input); got != want {
			t.Errorf("comfyShortName(%q) = %q, want %q", input, got, want)
		}
	}
}
