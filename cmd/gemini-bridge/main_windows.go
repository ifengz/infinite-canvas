// Windows 登录会话中运行。TLS 客户端证书和来源地址必须同时匹配。
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

var running atomic.Bool
var listen = flag.String("listen", "", "Windows 内网 IP")
var backend = flag.String("backend", "", "画布服务器内网 IP")
var shell = flag.String("shell", "pwsh.exe", "PowerShell 7")

func main() {
	flag.Parse()
	if !net.ParseIP(*listen).IsPrivate() || !net.ParseIP(*backend).IsPrivate() {
		log.Fatal("请指定内网地址")
	}
	exe, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	if err = os.Chdir(filepath.Dir(exe)); err != nil {
		log.Fatal(err)
	}
	cert, err := os.ReadFile("client.crt")
	if err != nil {
		log.Fatal(err)
	}
	clients := x509.NewCertPool()
	if !clients.AppendCertsFromPEM(cert) {
		log.Fatal("无效客户端证书")
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", status)
	mux.HandleFunc("POST /layers", layers)
	server := http.Server{Addr: net.JoinHostPort(*listen, "19447"), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 40 * time.Second, WriteTimeout: 17 * time.Minute, IdleTimeout: 20 * time.Second,
		TLSConfig: &tls.Config{MinVersion: tls.VersionTLS13, ClientCAs: clients, ClientAuth: tls.RequireAndVerifyClientCert},
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			host, _, err := net.SplitHostPort(r.RemoteAddr)
			if err != nil || (host != *backend && host != *listen) {
				http.Error(w, "forbidden", 403)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			mux.ServeHTTP(w, r)
		})}
	listener, err := net.Listen("tcp4", server.Addr)
	if err != nil {
		log.Fatal(err)
	}
	// Only this instance owns this directory, including leftovers after a reboot.
	if err = os.RemoveAll("jobs"); err != nil {
		log.Fatal(err)
	}
	if err = os.Mkdir("jobs", 0700); err != nil {
		log.Fatal(err)
	}
	log.Fatal(server.ServeTLS(listener, "server.crt", "server.key"))
}

func reserve() (net.Listener, error) { return net.Listen("tcp4", "127.0.0.1:19448") }

func status(w http.ResponseWriter, r *http.Request) {
	state := "空闲"
	if running.Load() {
		state = "拆层中"
	} else if lock, err := reserve(); err != nil {
		state = "代码评审占用中"
	} else {
		// The read-only probe must not block jobs or reviews while inspecting UIA.
		lock.Close()
		ctx, cancel := context.WithTimeout(r.Context(), 9*time.Second)
		defer cancel()
		if err := execute(ctx, "probe", nil, nil); err != nil {
			state = err.Error()
		}
	}
	json.NewEncoder(w).Encode(map[string]string{"state": state})
}

func layers(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	format := r.URL.Query().Get("format")
	if id == "" || len(id) > 128 || (format != "jpeg" && format != "png" && format != "webp") {
		http.Error(w, "invalid request", 400)
		return
	}
	lock, err := reserve()
	if err != nil {
		http.Error(w, "busy", 409)
		return
	}
	defer lock.Close()
	running.Store(true)
	defer running.Store(false)
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 24<<20))
	if err != nil || len(data) == 0 {
		http.Error(w, "invalid image", 400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 16*time.Minute)
	defer cancel()
	w.Header().Set("Content-Type", "application/x-ndjson")
	send := func(event map[string]any) error {
		event["id"] = id
		if err := json.NewEncoder(w).Encode(event); err != nil {
			return err
		}
		return http.NewResponseController(w).Flush()
	}
	if send(map[string]any{"progress": 3, "note": "Windows 已接收任务"}) != nil {
		return
	}
	if err := execute(ctx, format, data, send); err != nil {
		_ = send(map[string]any{"error": err.Error()})
	}
}

func execute(parent context.Context, format string, data []byte, send func(map[string]any) error) error {
	dir, err := os.MkdirTemp("jobs", "job-")
	if err != nil {
		return errors.New("无法创建拆层目录")
	}
	defer func() {
		if err := os.RemoveAll(dir); err != nil {
			log.Printf("清理失败: %v", err)
		}
	}()
	script, err := os.ReadFile("gemini_desktop.ps1")
	if err != nil || os.WriteFile(filepath.Join(dir, "bridge.ps1"), script, 0600) != nil {
		return errors.New("无法读取桌面脚本")
	}
	if data != nil && os.WriteFile(filepath.Join(dir, "input."+format), data, 0600) != nil {
		return errors.New("无法准备原图")
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	cmd := exec.CommandContext(ctx, *shell, "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-File", "bridge.ps1", format)
	cmd.Dir = dir
	if err := cmd.Start(); err != nil {
		return errors.New("无法启动 Windows PowerShell")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	last := time.Now()
	progress, note := 3, "Windows 已接收任务"
	for {
		select {
		case err := <-done:
			if ctx.Err() != nil {
				return errors.New("Windows 操作超时或已取消")
			}
			if err != nil {
				reason, readErr := os.ReadFile(filepath.Join(dir, "failure"))
				if readErr == nil && len(reason) > 0 {
					return errors.New(string(reason))
				}
				return errors.New("桌面脚本执行失败，请检查 Gemini 窗口")
			}
			if format == "probe" {
				return nil
			}
			for i := 0; i < 3; i++ {
				path := filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i))
				info, err := os.Stat(path)
				if err != nil || info.Size() > 32<<20 {
					return errors.New("图层缺失或超过 32 MB")
				}
				layer, err := os.ReadFile(path)
				if err != nil {
					return errors.New("读取图层失败")
				}
				if err = send(map[string]any{"layer": i + 1, "data": layer}); err != nil {
					return err
				}
			}
			return send(map[string]any{"complete": true})
		case <-ticker.C:
			if format == "probe" {
				continue
			}
			path := filepath.Join(dir, "status")
			if info, err := os.Stat(path); err == nil && info.ModTime().After(last) {
				raw, err := os.ReadFile(path)
				number, label, ok := strings.Cut(string(raw), "|")
				value, parseErr := strconv.Atoi(number)
				if err == nil && ok && parseErr == nil && value > 0 && value < 95 && label != "" {
					progress, note, last = value, label, info.ModTime()
				}
			}
			if time.Since(last) > 35*time.Second {
				cancel()
				<-done
				return errors.New("桌面连续 35 秒无响应，请检查 Windows 和 Gemini")
			}
			if err := send(map[string]any{"progress": progress, "note": note}); err != nil {
				cancel()
				<-done
				return err
			}
		}
	}
}
