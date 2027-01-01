package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func writeTestLayer(t *testing.T, dir string, index, w, h int, transparent bool) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 20, G: 40, B: 60, A: 255})
		}
	}
	if transparent {
		img.SetRGBA(0, 0, color.RGBA{A: 0})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", index)), buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestDesktopRejectsInvalidBridge(t *testing.T) {
	for _, address := range []string{"https://example.org:19447", "http://192.168.1.2:19447", "https://127.0.0.1:19447", "https://192.168.1.2:19447/other", "https://192.168.1.2:443"} {
		if _, err := desktopClient(address); err == nil || !strings.Contains(err.Error(), "内网") {
			t.Fatalf("invalid bridge address accepted: %s, %v", address, err)
		}
	}
}

func TestDesktopConnErrorClassifies(t *testing.T) {
	const target = "https://192.168.1.2:19447/status"
	for _, test := range []struct {
		name string
		err  error
		want string
	}{
		{"timeout", &url.Error{Op: "Get", URL: target, Err: context.DeadlineExceeded}, "超时"},
		{"certificate", &url.Error{Op: "Get", URL: target, Err: &tls.CertificateVerificationError{Err: x509.UnknownAuthorityError{}}}, "证书"},
		{"refused", &url.Error{Op: "Get", URL: target, Err: errors.New("dial tcp 192.168.1.2:19447: connectex: No connection could be made")}, "连接失败"},
	} {
		got := desktopConnError(test.err)
		if got == nil || !strings.Contains(got.Error(), test.want) {
			t.Fatalf("%s: got %v, want %q", test.name, got, test.want)
		}
	}
}

func initDesktopState(t *testing.T, task model.CanvasImageTask) desktopState {
	t.Helper()
	t.Chdir(t.TempDir())
	state := desktopState{Binding: desktopBinding(task), Nonce: uuid.NewString()}
	dir := desktopInput(task.ID) + ".layers"
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := state.save(dir); err != nil {
		t.Fatal(err)
	}
	return state
}

func TestStreamDesktopReturnsCanceledOnParentCancel(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	defer srv.Close()
	defer close(release)
	ctx, cancel := context.WithCancel(t.Context())
	go func() { <-started; cancel() }()
	task := model.CanvasImageTask{ID: "cancel-me", Status: "queued"}
	initDesktopState(t, task)
	if busy, err := streamDesktop(ctx, srv.Client(), srv.URL, &task, "png", image.Config{}, []byte("input")); busy || !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled on parent cancel, got busy=%v err=%v", busy, err)
	}
}

func TestSetDesktopStatusKeepsNewerProbe(t *testing.T) {
	clearDesktopStatus()
	defer clearDesktopStatus()
	started := time.Now().Add(-time.Second)
	setDesktopStatus("https://192.168.1.2:19447", true, "空闲", time.Now())
	setDesktopStatus("https://192.168.1.2:19447", false, "连接 Windows 桥接超时", started)
	desktopStatusCache.Lock()
	got := desktopStatusCache.value
	desktopStatusCache.Unlock()
	if !got.Online || got.State != "空闲" {
		t.Fatalf("stale manual probe overwrote newer cached status: %+v", got)
	}
}

func TestDesktopStreamRejectsInvalidResults(t *testing.T) {
	initDesktopState(t, model.CanvasImageTask{ID: "current"})
	for _, test := range []struct{ body, want string }{
		{`{"id":"other","complete":true}`, "不匹配"},
		{`{"id":"current","complete":true}`, "完整图层"},
		{`{"id":"current","titles":["底图","物体"]}`, "清单"},
		{`{"id":"current","layer":2,"data":"AQ=="}`, "无效"},
		{`{"id":"current","layer":1,"data":"AQ=="}{"id":"current","layer":1,"data":"AQ=="}`, "无效"},
		{`{"id":"current","error":"Windows 已锁屏"}`, "锁屏"},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, test.body) }))
		task := model.CanvasImageTask{ID: "current"}
		busy, err := streamDesktop(t.Context(), srv.Client(), srv.URL, &task, "png", image.Config{}, nil)
		srv.Close()
		desktopQueue.active = ""
		if busy || err == nil || !strings.Contains(err.Error(), test.want) || task.Status == "completed" {
			t.Fatalf("unexpected response: %v, %v", busy, err)
		}
	}
}

func TestDesktopBusyDoesNotSendImage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Expect") != "100-continue" {
			t.Error("image sent before desktop reservation")
		}
		w.WriteHeader(http.StatusConflict)
	}))
	defer srv.Close()
	task := model.CanvasImageTask{ID: "queued", Status: "queued"}
	initDesktopState(t, task)
	busy, err := streamDesktop(t.Context(), srv.Client(), srv.URL, &task, "png", image.Config{}, []byte("input"))
	if err != nil || !busy || task.Status != "queued" || task.StartedAt != "" {
		t.Fatalf("unexpected dispatch: busy=%t, status=%s, err=%v", busy, task.Status, err)
	}
}

func TestDesktopCancelledBeforeLateResult(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	task := model.CanvasImageTask{Status: "cancelled"}
	if err := finishDesktopLayers(ctx, &task, t.TempDir(), desktopState{}); err != context.Canceled || task.Status != "cancelled" || len(task.ImageURLs) != 0 {
		t.Fatalf("cancelled task accepted results: %s, %v", task.Status, err)
	}
}

func TestDesktopResumeNeverSendsAgain(t *testing.T) {
	task := model.CanvasImageTask{ID: "resume", UserID: "owner", NodeID: "node", SourceID: "project", RequestBody: "sha256:abc"}
	state := initDesktopState(t, task)
	dir := desktopInput(task.ID) + ".layers"
	challenge := uuid.NewString()
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v2/permit" {
			calls++
			persisted, err := readDesktopState(task)
			if err != nil || !persisted.Issued || r.Header.Get("X-Desktop-Challenge") != challenge {
				t.Error("permit issued before durable write")
			}
			w.WriteHeader(503) // 确认响应丢失
			return
		}
		q := r.URL.Query()
		if q.Get("resume") != "1" || q.Get("skip") != "1" || q.Get("topic") != state.Topic || q.Get("nonce") != state.Nonce || r.ContentLength != 0 {
			t.Error("resubmitted original or lost checkpoint")
		}
		fmt.Fprint(w, `{"id":"resume","topic":"https://gemini.google.com/app/different"}`)
	}))
	defer srv.Close()
	defer func() { desktopQueue.active = "" }()
	if err := state.permit(t.Context(), dir, srv.Client(), srv.URL, challenge); err == nil {
		t.Fatal("lost acknowledgement accepted")
	}
	state, err := readDesktopState(task)
	if err != nil {
		t.Fatal(err)
	}
	if err := state.permit(t.Context(), dir, srv.Client(), srv.URL, uuid.NewString()); err == nil || calls != 1 {
		t.Fatal("duplicate permit")
	}
	state.Topic = "https://gemini.google.com/app/abc"
	state.Titles = []string{"底板", "产品"}
	writeTestLayer(t, dir, 0, 40, 40, false)
	data, err := os.ReadFile(filepath.Join(dir, "layer-0.bin"))
	if err != nil {
		t.Fatal(err)
	}
	if err := state.accept(&task, dir, image.Config{Width: 40, Height: 40}, data); err != nil {
		t.Fatal(err)
	}
	if err := state.accept(&task, dir, image.Config{}, data); !errors.Is(err, errDesktopDownload) {
		t.Fatal("duplicate accepted")
	}
	if _, err := streamDesktop(t.Context(), srv.Client(), srv.URL, &task, "png", image.Config{}, data); err == nil || !strings.Contains(err.Error(), "会话不匹配") {
		t.Fatalf("wrong session: %v", err)
	}
	task.UserID = "other"
	if _, err := readDesktopState(task); err == nil {
		t.Fatal("wrong owner accepted")
	}
}

func TestDesktopDownloadAfterDisconnect(t *testing.T) {
	// repository.DB 只初始化一次，在子进程内使用空库以隔离服务重启。
	const marker = "CANVAS_DESKTOP_RESUME_TEST"
	if os.Getenv(marker) != "1" {
		cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestDesktopDownloadAfterDisconnect$", "-test.timeout=30s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v: %s", err, output)
		}
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:", AILogDir: t.TempDir()}
	task := model.CanvasImageTask{ID: "client_image_task_resume", UserID: "test-owner", Source: "canvas", SourceID: "canvas", NodeID: "node", Model: DesktopLayers, Status: "processing"}
	state := initDesktopState(t, task)
	if _, err := repository.SaveCanvasImageTask(task); err != nil {
		t.Fatal(err)
	}
	defer func() { desktopQueue.active = "" }()
	const topic = "https://gemini.google.com/app/original"
	titles := []string{"背景", "前景"}
	images := t.TempDir()
	writeTestLayer(t, images, 0, 8, 8, false)
	writeTestLayer(t, images, 1, 8, 8, true)
	var requests, permits, busy int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v2/permit" {
			permits++
			w.WriteHeader(http.StatusNoContent)
			return
		}
		requests++
		q := r.URL.Query()
		if q.Get("nonce") != state.Nonce || q.Get("id") != task.ID {
			t.Error("identity changed")
		}
		send := func(k string, v any) {
			event := map[string]any{"id": task.ID, k: v}
			if k == "layer" {
				data, err := os.ReadFile(filepath.Join(images, fmt.Sprintf("layer-%d.bin", v.(int)-1)))
				if err != nil {
					t.Error(err)
				}
				event["data"] = data
			}
			if err := json.NewEncoder(w).Encode(event); err != nil {
				t.Error(err)
			}
		}
		if requests == 1 {
			if q.Has("resume") || r.ContentLength == 0 {
				t.Error("missing original")
			}
			send("challenge", uuid.NewString())
		} else if q.Get("skip") != "1" || q.Get("resume") != "1" || q.Get("topic") != topic || r.ContentLength != 0 {
			t.Error("failed to resume exactly at layer 2")
		} else if busy == 0 {
			// 刚断开的桥接进程仍持有桌面锁。
			busy++
			w.WriteHeader(http.StatusConflict)
			return
		}
		send("topic", topic)
		send("titles", titles)
		switch requests {
		case 1:
			send("layer", 1) // 断线
		case 3:
			send("error", "Windows 已锁屏")
		case 4:
			send("layer", 2)
			send("complete", true)
		default:
			t.Error("unexpected resubmission")
		}
	}))
	defer srv.Close()
	run := func() error {
		_, err := streamDesktop(t.Context(), srv.Client(), srv.URL, &task, "png", image.Config{Width: 8, Height: 8}, []byte("source"))
		return err
	}
	if err := run(); err == nil || !strings.Contains(err.Error(), "锁屏") {
		t.Fatalf("lost interruption: %v", err)
	}
	if len(task.ImageURLs) != 0 {
		t.Fatal("partial result became visible")
	}
	stamp := now()
	if err := repository.FailInterruptedCanvasTasks(stamp); err != nil {
		t.Fatal(err)
	}
	interrupted, err := repository.InterruptedDesktopTasks(stamp)
	if err != nil || len(interrupted) != 1 || interrupted[0].ID != task.ID || len(interrupted[0].ImageURLs) != 0 {
		t.Fatalf("interruption records=%d err=%v", len(interrupted), err)
	}
	task = interrupted[0]
	task.Status, task.Error, task.CompletedAt = "queued", "", ""
	if err := repository.RetryDesktopTask(task); err != nil {
		t.Fatal(err)
	}
	if err := repository.RetryDesktopTask(task); err == nil {
		t.Fatal("duplicate retry accepted")
	}
	if err := run(); err != nil {
		t.Fatal(err)
	}
	saved, ok, err := repository.GetUserCanvasImageTask(task.UserID, task.ID)
	if err != nil || !ok || permits != 1 || busy != 1 || requests != 4 || saved.Status != "completed" || len(saved.ImageURLs) != 2 || !slices.Equal(desktopTitles(saved), titles) {
		t.Fatalf("permits=%d requests=%d status=%s layers=%d err=%v", permits, requests, saved.Status, len(saved.ImageURLs), err)
	}
}

func TestFinishDesktopLayersRejectsInvalidLayers(t *testing.T) {
	source := image.Config{Width: 40, Height: 40}
	accept := func(dir string) error {
		var task model.CanvasImageTask
		var state desktopState
		for i := range 3 {
			data, err := os.ReadFile(filepath.Join(dir, fmt.Sprintf("layer-%d.bin", i)))
			if err != nil {
				return err
			}
			if err := state.accept(&task, dir, source, data); err != nil {
				return err
			}
		}
		return nil
	}
	t.Run("背景带透明像素", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, true)
		writeTestLayer(t, dir, 1, 40, 40, true)
		writeTestLayer(t, dir, 2, 40, 40, true)
		if err := accept(dir); err == nil || !strings.Contains(err.Error(), "不透明底图") {
			t.Fatalf("expected opaque background error, got %v", err)
		}
	})
	t.Run("重复图层", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, false)
		writeTestLayer(t, dir, 1, 40, 40, true)
		data, _ := os.ReadFile(filepath.Join(dir, "layer-1.bin"))
		_ = os.WriteFile(filepath.Join(dir, "layer-2.bin"), data, 0600)
		if err := accept(dir); err == nil || !strings.Contains(err.Error(), "重复") {
			t.Fatalf("expected duplicate layer error, got %v", err)
		}
	})
	t.Run("前景缺少不透明主体", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, false)
		writeTestLayer(t, dir, 1, 40, 40, true)
		img := image.NewRGBA(image.Rect(0, 0, 40, 40))
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "layer-2.bin"), buf.Bytes(), 0600); err != nil {
			t.Fatal(err)
		}
		if err := accept(dir); err == nil || !strings.Contains(err.Error(), "主体") {
			t.Fatalf("expected missing solid pixels error, got %v", err)
		}
	})
}

func TestDesktopScriptAllowsPlaceholdersButRejectsDraft(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("PowerShell UI helper test runs on Windows")
	}
	raw, err := os.ReadFile("gemini_desktop.ps1")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	for _, want := range []string{
		"function Get-Editor {",
		"$empty=Test-EmptyEditor $field.Current.Value $control.Current.ClassName",
		"if(-not (Get-Editor).Empty -or",
		"if(-not $editor.Empty){throw 'Draft'}",
		"$editor.Field.SetValue($prompt)",
		"(Get-Editor).Empty){",
	} {
		if !strings.Contains(source, want) {
			t.Fatalf("desktop script missing call-site pattern %q", want)
		}
	}
	runDesktopScriptCheck(t, `
Expect 'null value' (Test-EmptyEditor $null 'ql-editor ql-blank') $false
Expect 'non-string value' (Test-EmptyEditor 123 'ql-editor ql-blank') $false
Expect 'null class' (Test-EmptyEditor 'Ask Gemini' $null) $false
Expect 'non-string class' (Test-EmptyEditor 'Ask Gemini' 123) $false
Expect 'empty' (Test-EmptyEditor '' 'ql-editor ql-blank textarea') $true
Expect 'new chat whitespace' (Test-EmptyEditor ' ' 'ql-editor textarea') $true
Expect 'unrecognized editor' (Test-EmptyEditor ' ' 'plain') $false
Expect 'draft surrounded by spaces' (Test-EmptyEditor ' draft ' 'ql-editor textarea') $false
Expect 'Ask Gemini placeholder' (Test-EmptyEditor ('Ask Gemini' + [Environment]::NewLine) 'ql-editor ql-blank textarea') $true
Expect 'Try @ placeholder' (Test-EmptyEditor ('Try @ for more' + [Environment]::NewLine) 'ql-editor ql-blank textarea') $true
Expect 'lowercase variant' (Test-EmptyEditor 'try @ for more' 'ql-editor ql-blank textarea') $false
Expect 'uppercase variant' (Test-EmptyEditor 'ASK GEMINI' 'ql-editor ql-blank textarea') $false
Expect 'same-text draft Ask Gemini' (Test-EmptyEditor 'Ask Gemini' 'ql-editor textarea') $false
Expect 'same-text draft Try @' (Test-EmptyEditor 'Try @ for more' 'ql-editor textarea') $false
Expect 'draft with stale class' (Test-EmptyEditor 'draft text' 'ql-editor ql-blank textarea') $false
Expect 'placeholder prefix draft' (Test-EmptyEditor 'Try @ for more extra' 'ql-editor ql-blank textarea') $false
Expect 'class token boundary' (Test-EmptyEditor 'Ask Gemini' 'ql-editor ql-blank-extra') $false
`)
}

func TestDesktopScriptWaitsForThreeMenusInSameChat(t *testing.T) {
	runDesktopScriptCheck(t, `
$part=Join-Path $PSScriptRoot 'layer-0.part'
[IO.File]::WriteAllText("$part.jpeg",'image')
Expect 'suffix after save dialog' (Get-SavedLayer $part).Name 'layer-0.part.jpeg'
[IO.File]::WriteAllText("$part.png",'image')
try {Get-SavedLayer $part; throw 'accepted two candidates'} catch {if($_.Exception.Message -ne 'Ambiguous download'){throw}}
$newChatUrl='https://gemini.google.com/app'
$topic=$newChatUrl
$url="$newChatUrl/abc"
$prompt='unique task'
$job=@{Resume=$true}
$titles=@()
$manifest='LAYERS=3|背景|中景|主体'
function Publish-Value($file,$value){if($file -eq 'titles'){$script:published=$value}}
$i=1
$clock=[datetime]::MinValue
function Get-Date { $script:clock }
function Start-Sleep($Milliseconds){ $script:clock=$clock.AddMilliseconds($Milliseconds) }
function Write-Stage($progress,$note){ $script:lastNote=$note }
function Get-Field($control){ $control }
function elements($base){
    if(!$base){
        if($missingDocs -gt 0){$script:missingDocs--; return}
        @{Current=@{ControlType=@{ProgrammaticName='ControlType.Document'};Value=$url}}
        @{Current=@{Name=$shownPrompt}}
        @{Current=@{AutomationId='model-response-message-content-1'}}
        if($busy){@{Current=@{Name='Stop response'}}}else{@{Current=@{Name='Good response'}}}
        return
    }
    if($base.Children){return $base.Children}
    $count=$frames[[math]::Min($script:frame++, $frames.Count-1)]
    @{Current=@{Name=$manifest;ControlType=@{ProgrammaticName='ControlType.Text'}}}
    @{Current=@{Name='';ControlType=@{ProgrammaticName='ControlType.Text'}}}
    for($n=0;$n -lt $count;$n++){
        $children=@(
            @{Current=@{ClassName='image loaded';ControlType=@{ProgrammaticName='ControlType.Image'}}}
            @{Current=@{Name='Edit image';ControlType=@{ProgrammaticName='ControlType.Button'}}}
            @{Current=@{Name='More options';ControlType=@{ProgrammaticName='ControlType.Button'}};Index=$n}
        )
        @{Current=@{ClassName='generated-image large';ControlType=@{ProgrammaticName='ControlType.Group'}};Children=$children}
        $children
    }
}
$shownPrompt=$prompt
$missingDocs=2
Expect 'document recovers' (Get-Topic) $url
Expect 'two document retries' $clock.Millisecond 800
try {Get-Topic -NewChat; throw 'accepted old chat'} catch {
    if($_.Exception.Message -ne 'New chat failed'){throw}
}
$frame=0
$frames=0,2,3,2,3,3
$options=Get-ImageMenus -Confirm
Expect 'stable consecutive frames' $frame 6
Expect 'menu order' $options[2].Index 2
Expect 'bound chat' $topic $url
Expect 'progress contains count' ($lastNote -like '*2/3*') $true
foreach($count in 2,4,3){
    $busy=$count -eq 3
    $frames=@($count)
    $start=$clock
    try {Get-ImageMenus; throw 'accepted invalid response'} catch {
        if($_.Exception.Message -notlike "*第 2 层*$count/3*"){throw}
    }
    Expect 'bounded wait' ($clock-$start).TotalSeconds 15
}
$busy=$false
foreach($n in 2,4,6){
    $titles=@()
    $frames=@($n)
    $manifest="LAYERS=$n|"+((1..$n | ForEach-Object {"对象$_"}) -join '|')
    Expect 'dynamic count' @(Get-ImageMenus -Confirm).Count $n
    Expect 'declared names' ($published | ConvertFrom-Json).Count $n
}
$titles=@()
$manifest='Your image is ready.'
$frames=2,2,2,2,2,4
$frame=0
Expect 'native late images' @(Get-ImageMenus -Confirm).Count 4
Expect 'wait five seconds after fourth image' $frame 16
$manifest='LAYERS=2|背景|图片'
try {Get-ImageMenus; throw 'accepted changed titles'} catch {if($_.Exception.Message -ne 'Plan changed'){throw}}
foreach($bad in '','LAYERS=1|底','LAYERS=2|底|底','LAYERS=2|底|','LAYERS=4|底|中|顶','LAYERS=7|1|2|3|4|5|6|7'){
    $manifest=$bad
    Expect 'invalid plan' @(Read-LayerPlan (elements 1)).Count 0
}
$titles=@()
$manifest='身为一个语言模型，我没办法提供这方面的帮助。'
$frames=@(0)
$start=$clock
try {Get-ImageMenus -Confirm; throw 'accepted text without images'} catch {if($_.Exception.Message -ne 'Text only'){throw}}
Expect 'wait for late images before classifying text' ($clock-$start).TotalSeconds 15
$shownPrompt='other task'
try {Get-ImageMenus; throw 'accepted another prompt'} catch {
    if($_.Exception.Message -ne 'Topic changed'){throw}
}
$shownPrompt=$prompt
$url="$newChatUrl/ABC"
try {Get-ImageMenus; throw 'accepted changed chat'} catch {
    if($_.Exception.Message -ne 'Topic changed'){throw}
}
`)
}

func runDesktopScriptCheck(t *testing.T, cases string) {
	t.Helper()
	if runtime.GOOS != "windows" {
		t.Skip("PowerShell UI helper test runs on Windows")
	}
	abs, err := filepath.Abs("gemini_desktop.ps1")
	if err != nil {
		t.Fatal(err)
	}
	quoted := "'" + strings.ReplaceAll(abs, "'", "''") + "'"
	check := "$ErrorActionPreference='Stop'\n" +
		"$source=[IO.File]::ReadAllText(" + quoted + ",[Text.Encoding]::UTF8)\n" + `
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors[0]}
$functions=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst]},$true)
foreach($fn in $functions){Invoke-Expression $fn.Extent.Text}
function Expect($name,$actual,$expected){if($actual -ne $expected){throw "$name actual=$actual expected=$expected"}}
` + cases + "Write-Output 'desktop checks passed'\n"
	path := filepath.Join(t.TempDir(), "prompt_check.ps1")
	if err := os.WriteFile(path, append([]byte{0xef, 0xbb, 0xbf}, []byte(check)...), 0600); err != nil {
		t.Fatal(err)
	}
	shell, err := exec.LookPath("powershell.exe")
	if err != nil {
		shell = filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	}
	out, err := exec.Command(shell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path).CombinedOutput()
	if err != nil {
		t.Fatalf("desktop helper check failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "desktop checks passed") {
		t.Fatalf("desktop helper check produced unexpected output:\n%s", out)
	}
}

func TestDesktopOriginalFallsBackToLayerComposite(t *testing.T) {
	pngURL := func(fill color.RGBA, leftOnly bool) string {
		img := image.NewRGBA(image.Rect(0, 0, 8, 8))
		draw.Draw(img, img.Bounds(), &image.Uniform{C: fill}, image.Point{}, draw.Src)
		if leftOnly {
			for y := 0; y < 8; y++ {
				for x := 4; x < 8; x++ {
					img.SetRGBA(x, y, color.RGBA{})
				}
			}
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			t.Fatal(err)
		}
		return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	}
	task := model.CanvasImageTask{
		ID: "missing-input-test-only", Model: DesktopLayers, Status: "completed",
		ImageURLs: []string{pngURL(color.RGBA{0, 0, 255, 255}, false), pngURL(color.RGBA{255, 0, 0, 255}, true)},
	}
	got, err := DesktopOriginal(task)
	if err != nil || !strings.HasPrefix(got, "data:image/jpeg;base64,") {
		t.Fatalf("DesktopOriginal composite = %s, %v", got[:30], err)
	}
	raw, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(got, "data:image/jpeg;base64,"))
	decoded, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	rLeft, _, bLeft, _ := decoded.At(1, 1).RGBA()
	rRight, _, bRight, _ := decoded.At(6, 6).RGBA()
	if rLeft>>8 < 200 || bLeft>>8 > 60 || bRight>>8 < 200 || rRight>>8 > 60 {
		t.Fatalf("unexpected composited pixels: left=(%d,%d) right=(%d,%d)", rLeft>>8, bLeft>>8, rRight>>8, bRight>>8)
	}
	task.Status = "failed"
	if _, err := DesktopOriginal(task); err == nil {
		t.Fatal("expected error when input missing and task not completed")
	}
}
