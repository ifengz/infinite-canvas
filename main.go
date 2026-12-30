package main

import (
	"context"
	"log"
	"net"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/handler"
	"github.com/tigerowo/infinite-canvas/router"
	"github.com/tigerowo/infinite-canvas/service"
)

func main() {
	if err := config.Load(); err != nil {
		log.Fatal(err)
	}
	if err := service.EnsureDefaultAdmin(); err != nil {
		log.Fatal(err)
	}
	if err := service.EnsureDefaultAgentSkills(); err != nil {
		log.Fatal(err)
	}
	service.StartPromptSyncScheduler()
	service.StartModelPriceSyncScheduler()
	service.StartCanvasProjectCleanupScheduler()
	service.FailInterruptedCanvasTasks()
	service.StartImageArchives(context.Background())
	handler.StartVideoTaskPoller()
	service.WakeComfyBridgePoller()
	go func() {
		if _, err := service.PrepareCanvasVideoFFmpeg(context.Background()); err != nil {
			log.Printf("准备视频分析 FFmpeg 失败: %v", err)
		}
	}()
	// 默认只监听本机回环地址：本地 go run 不会触发 Windows 防火墙弹窗，也不把开发服务暴露到局域网。
	// 需要局域网访问时设置 HOST=0.0.0.0。
	log.Fatal(router.New().Run(net.JoinHostPort(config.Cfg.Host, config.Cfg.Port)))
}
