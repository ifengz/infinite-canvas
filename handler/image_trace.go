package handler

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptrace"
	"regexp"
	"sync"
	"sync/atomic"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

// 单个任务串行执行，只有 HTTP 回调和请求体读取可能跨 goroutine。
type imageTrace struct {
	received, prepared, queued, started time.Time
	inputBytes                          int64
	attempt                             int
	parse, storage                      time.Duration
	outcome                             string
}

func elapsedMS(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

func (t *imageTrace) finish(task *model.CanvasImageTask, info *imageRequestInfo) {
	service.LogImageTiming(map[string]any{
		"event": "task", "task_id": task.ID, "model": task.Model, "channel_id": task.ChannelID,
		"requested_size": info.size, "attempts": t.attempt, "outcome": t.outcome,
		"received_at": t.received.UTC(), "input_bytes": t.inputBytes,
		"receive_prepare_ms": elapsedMS(t.prepared.Sub(t.received)), "enqueue_ms": elapsedMS(t.queued.Sub(t.prepared)),
		"queue_ms": elapsedMS(t.started.Sub(t.queued)), "parse_ms": elapsedMS(t.parse),
		"store_ms": elapsedMS(t.storage), "total_ms": elapsedMS(time.Since(t.received)),
	})
}

var imageHTTPInFlight atomic.Int64
var imageRequestID = regexp.MustCompile(`^[a-zA-Z0-9_.:-]{1,128}$`)

// 字节数为 HTTP 实体读数，不含协议头。连接重用时 acquire 包含等待连接池的时间。
type imageTransfer struct {
	io.ReadCloser
	fields                                                 map[string]any
	firstData, done                                        time.Time
	mu                                                     sync.Mutex
	start, get, connected, wrote, first, headers, lastData time.Time
	connections                                            int
	reused                                                 bool
	writeFailed                                            bool
	sent                                                   atomic.Int64
	received                                               int64
	response                                               *http.Response
	readErr                                                error
}

func (r *canvasTaskRecorder) sendTracedImage(client *http.Client, req *http.Request, channelID string, ctx aiLogContext) (*http.Response, error) {
	trace := r.image.trace
	trace.attempt++
	t := &imageTransfer{start: time.Now()}
	t.fields = map[string]any{
		"event": "http", "task_id": r.imageTaskID, "channel_id": channelID, "model": ctx.Model,
		"attempt": trace.attempt, "started_at": t.start.UTC(), "prepare_ms": elapsedMS(t.start.Sub(ctx.StartedAt)),
		"timeout_ms": client.Timeout.Milliseconds(), "in_flight": imageHTTPInFlight.Add(1), "request_length": req.ContentLength,
	}
	resp, err := service.SendImageRequest(client, t.trace(req))
	if err != nil {
		t.finish(err)
		return resp, err
	}
	t.headers, t.response, t.ReadCloser = time.Now(), resp, resp.Body
	resp.Body = t
	return resp, nil
}

type imageUpload struct {
	io.ReadCloser
	sent *atomic.Int64
}

func (r imageUpload) Read(p []byte) (int, error) {
	n, err := r.ReadCloser.Read(p)
	r.sent.Add(int64(n))
	return n, err
}

func (t *imageTransfer) trace(req *http.Request) *http.Request {
	trace := &httptrace.ClientTrace{
		GetConn: func(string) {
			t.mu.Lock()
			defer t.mu.Unlock()
			t.connections++
			t.get = time.Now()
			t.connected, t.wrote, t.first = time.Time{}, time.Time{}, time.Time{}
		},
		GotConn: func(c httptrace.GotConnInfo) {
			t.mu.Lock()
			defer t.mu.Unlock()
			t.connected, t.reused = time.Now(), c.Reused
		},
		WroteRequest: func(w httptrace.WroteRequestInfo) {
			t.mu.Lock()
			defer t.mu.Unlock()
			t.wrote, t.writeFailed = time.Now(), w.Err != nil
		},
		GotFirstResponseByte: func() {
			t.mu.Lock()
			defer t.mu.Unlock()
			t.first = time.Now()
		},
	}
	r := req.WithContext(httptrace.WithClientTrace(req.Context(), trace))
	if r.Body != nil && r.Body != http.NoBody {
		r.Body = imageUpload{r.Body, &t.sent}
	}
	if getBody := r.GetBody; getBody != nil {
		r.GetBody = func() (io.ReadCloser, error) {
			body, err := getBody()
			if err != nil {
				return nil, err
			}
			return imageUpload{body, &t.sent}, nil
		}
	}
	return r
}

func (t *imageTransfer) Read(p []byte) (int, error) {
	n, err := t.ReadCloser.Read(p)
	if n > 0 {
		t.lastData = time.Now()
		if t.firstData.IsZero() {
			t.firstData = t.lastData
		}
		t.received += int64(n)
	}
	if err != nil {
		t.done = time.Now()
		if err != io.EOF {
			t.readErr = err
		}
	}
	return n, err
}

func (t *imageTransfer) Close() error {
	t.finish(t.readErr)
	return t.ReadCloser.Close()
}

// 回调缺失（如未取得连接）时省略相应字段。早回包可与上传重叠。
func (t *imageTransfer) finish(err error) {
	fields := t.fields
	end := t.done
	if end.IsZero() {
		end = time.Now()
		if !t.headers.IsZero() {
			fields["partial_read"] = true
			if !t.lastData.IsZero() {
				end = t.lastData
			}
		}
	}
	imageHTTPInFlight.Add(-1)
	t.mu.Lock()
	defer t.mu.Unlock()
	span := func(key string, from, to time.Time) {
		if !from.IsZero() && !to.IsZero() && !to.Before(from) {
			fields[key] = elapsedMS(to.Sub(from))
		}
	}
	span("http_ms", t.start, end)
	if !t.get.IsZero() {
		span("acquire_ms", t.start, t.connected)
	}
	span("upload_ms", t.connected, t.wrote)
	span("wait_first_byte_ms", t.wrote, t.first)
	span("headers_ms", t.first, t.headers)
	span("download_ms", t.headers, end)
	span("first_body_byte_ms", t.headers, t.firstData)
	span("last_data_to_end_ms", t.lastData, end)
	fields["connection_attempts"] = t.connections
	if !t.connected.IsZero() {
		fields["reused"] = t.reused
	}
	fields["request_bytes"], fields["response_bytes"] = t.sent.Load(), t.received
	if resp := t.response; resp != nil {
		fields["status"], fields["protocol"] = resp.StatusCode, resp.Proto
		fields["response_length"] = resp.ContentLength
		for _, key := range []string{"X-Request-Id", "Request-Id", "X-Amzn-Requestid", "X-Oneapi-Request-Id", "X-New-Api-Request-Id"} {
			if id := resp.Header.Get(key); imageRequestID.MatchString(id) {
				fields["upstream_request_id"] = id
				fields["id_header"] = key
				break
			}
		}
	}
	if err != nil {
		fields["error"] = service.ImageNetworkError(err)
		fields["error_type"] = fmt.Sprintf("%T", err)
		switch {
		case !t.headers.IsZero():
			fields["error_stage"] = "download"
		case t.connected.IsZero():
			fields["error_stage"] = "connect"
			span("acquire_ms", t.start, end)
		case t.wrote.IsZero() || t.writeFailed:
			fields["error_stage"] = "upload"
			span("upload_ms", t.connected, end)
		case t.first.IsZero():
			fields["error_stage"] = "wait_response"
			span("wait_first_byte_ms", t.wrote, end)
		default:
			fields["error_stage"] = "headers"
			span("headers_ms", t.first, end)
		}
	}
	service.LogImageTiming(fields)
}
