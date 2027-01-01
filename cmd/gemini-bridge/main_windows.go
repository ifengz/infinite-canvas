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
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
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
	mux.HandleFunc("POST /v2/layers", layers)
	mux.HandleFunc("POST /v2/permit", permit)
	server := http.Server{Addr: net.JoinHostPort(*listen, "19447"), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 40 * time.Second, WriteTimeout: 23 * time.Minute, IdleTimeout: 20 * time.Second,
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
		if err := execute(ctx, "probe", nil, nil, nil); err != nil {
			state = err.Error()
		}
	}
	json.NewEncoder(w).Encode(map[string]string{"state": state})
}

// 只有持有本次 mTLS 流随机挑战的调度端能解锁一次发送。
var permits sync.Map

func permit(w http.ResponseWriter, r *http.Request) {
	ch, ok := permits.LoadAndDelete(r.Header.Get("X-Desktop-Challenge"))
	if !ok {
		http.Error(w, "expired", http.StatusConflict)
		return
	}
	close(ch.(chan struct{}))
	w.WriteHeader(http.StatusNoContent)
}

type desktopJob struct {
	Nonce  string
	Resume bool
	Topic  string
	Skip   int
}

func layers(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	format := r.URL.Query().Get("format")
	if id == "" || len(id) > 128 || (format != "jpeg" && format != "png" && format != "webp") {
		http.Error(w, "invalid request", 400)
		return
	}
	var job *desktopJob
	if r.URL.Path == "/v2/layers" {
		q := r.URL.Query()
		job = &desktopJob{Nonce: q.Get("nonce"), Resume: q.Get("resume") == "1", Topic: q.Get("topic")}
		if job.Resume {
			skip, err := strconv.Atoi(q.Get("skip"))
			if err != nil || skip < 0 || skip > 5 {
				http.Error(w, "invalid position", 400)
				return
			}
			job.Skip = skip
		}
		if uuid.Validate(job.Nonce) != nil || !job.Resume && (q.Has("topic") || q.Has("skip") || q.Has("resume")) {
			http.Error(w, "invalid task", 400)
			return
		}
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
	if err != nil || (len(data) == 0) != (job != nil && job.Resume) {
		http.Error(w, "invalid image", 400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 22*time.Minute)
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
	if err := execute(ctx, format, data, job, send); err != nil {
		_ = send(map[string]any{"error": err.Error(), "retryDownload": errors.Is(err, retryDownload)})
	}
}

var retryDownload = errors.New("下载未完成")

func execute(parent context.Context, format string, data []byte, job *desktopJob, send func(map[string]any) error) error {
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
	if job != nil {
		raw, err := json.Marshal(job)
		if err != nil || os.WriteFile(filepath.Join(dir, "job.json"), raw, 0600) != nil {
			return errors.New("无法准备任务参数")
		}
	}
	if len(data) > 0 && os.WriteFile(filepath.Join(dir, "input."+format), data, 0600) != nil {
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
	next, total := 0, 3
	var granted, bound bool
	if job != nil {
		next, total, granted = job.Skip, 0, job.Resume
	}
	// 脚本以重命名发布完整文件。每次心跳和进程退出时都取走已完成的图层。
	drain := func(final bool) error {
		if format == "probe" || job == nil && !final {
			return nil
		}
		if !granted && job != nil {
			if _, err := os.Stat(filepath.Join(dir, "ready")); errors.Is(err, os.ErrNotExist) {
				return nil
			} else if err != nil {
				return err
			}
			challenge := uuid.NewString()
			ack := make(chan struct{})
			permits.Store(challenge, ack)
			defer permits.Delete(challenge)
			if err := send(map[string]any{"challenge": challenge}); err != nil {
				return err
			}
			select {
			case <-ack:
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if err := os.WriteFile(filepath.Join(dir, "permit"), nil, 0600); err != nil {
					return errors.New("无法确认发送许可")
				}
				granted = true
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(15 * time.Second):
				return errors.New("画布服务器发送许可超时")
			}
		}
		if job != nil && !bound {
			raw, err := os.ReadFile(filepath.Join(dir, "topic"))
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			if err != nil || len(raw) == 0 || len(raw) > 200 {
				return errors.New("会话标识无效")
			}
			if err := send(map[string]any{"topic": string(raw)}); err != nil {
				return err
			}
			bound = true
		}
		if total == 0 {
			raw, err := os.ReadFile(filepath.Join(dir, "titles"))
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			var titles []string
			if err != nil || json.Unmarshal(raw, &titles) != nil || len(titles) < 2 || len(titles) > 6 || next >= len(titles) {
				return errors.New("图层清单或续传位置无效")
			}
			if err := send(map[string]any{"titles": titles}); err != nil {
				return err
			}
			total = len(titles)
		}
		for next < total {
			path := filepath.Join(dir, fmt.Sprintf("layer-%d.bin", next))
			info, err := os.Stat(path)
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			if err != nil || info.Size() == 0 || info.Size() > 32<<20 {
				return errors.New("图层缺失或超过 32 MB")
			}
			layer, err := os.ReadFile(path)
			if err != nil {
				return errors.New("读取图层失败")
			}
			if err = send(map[string]any{"layer": next + 1, "data": layer}); err != nil {
				return err
			}
			next++
		}
		return nil
	}
	for {
		select {
		case err := <-done:
			if ctx.Err() != nil {
				return errors.New("Windows 操作超时或已取消")
			}
			if job != nil || err == nil {
				if drainErr := drain(true); drainErr != nil {
					return drainErr
				}
			}
			if err != nil {
				reason, readErr := os.ReadFile(filepath.Join(dir, "failure"))
				if readErr == nil && len(reason) > 0 {
					if _, err := os.Stat(filepath.Join(dir, "retry-download")); err == nil {
						return fmt.Errorf("%w：%s", retryDownload, reason)
					}
					return errors.New(string(reason))
				}
				return errors.New("桌面脚本执行失败，请检查 Gemini 窗口")
			}
			if format == "probe" {
				return nil
			}
			if total == 0 || next != total {
				return errors.New("桌面未提供完整图层")
			}
			return send(map[string]any{"complete": true})
		case <-ticker.C:
			if format == "probe" {
				continue
			}
			if err := drain(false); err != nil {
				cancel()
				<-done
				return err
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
