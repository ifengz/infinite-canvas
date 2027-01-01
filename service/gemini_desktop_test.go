package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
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
	"strings"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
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
	for _, test := range []struct{ body, want string }{
		{`{"id":"other","complete":true}`, "不匹配"},
		{`{"id":"current","complete":true}`, "三个图层"},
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
	busy, err := streamDesktop(t.Context(), srv.Client(), srv.URL, &task, "png", image.Config{}, []byte("input"))
	if err != nil || !busy || task.Status != "queued" || task.StartedAt != "" {
		t.Fatalf("unexpected dispatch: busy=%t, status=%s, err=%v", busy, task.Status, err)
	}
}

func TestDesktopCancelledBeforeLateResult(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	task := model.CanvasImageTask{Status: "cancelled"}
	if err := finishDesktopLayers(ctx, &task, t.TempDir(), image.Config{}); err != context.Canceled || task.Status != "cancelled" || len(task.ImageURLs) != 0 {
		t.Fatalf("cancelled task accepted results: %s, %v", task.Status, err)
	}
}

func TestFinishDesktopLayersRejectsInvalidLayers(t *testing.T) {
	source := image.Config{Width: 40, Height: 40}
	t.Run("背景带透明像素", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, true)
		writeTestLayer(t, dir, 1, 40, 40, true)
		writeTestLayer(t, dir, 2, 40, 40, true)
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "不透明底图") {
			t.Fatalf("expected opaque background error, got %v", err)
		}
	})
	t.Run("重复图层", func(t *testing.T) {
		dir := t.TempDir()
		writeTestLayer(t, dir, 0, 40, 40, false)
		writeTestLayer(t, dir, 1, 40, 40, true)
		data, _ := os.ReadFile(filepath.Join(dir, "layer-1.bin"))
		_ = os.WriteFile(filepath.Join(dir, "layer-2.bin"), data, 0600)
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "重复") {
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
		if err := finishDesktopLayers(context.Background(), &model.CanvasImageTask{}, dir, source); err == nil || !strings.Contains(err.Error(), "主体") {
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
		"Empty=(Test-EmptyEditor $field.Current.Value $control.Current.ClassName)",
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
$newChatUrl='https://gemini.google.com/app'
$topic=$newChatUrl
$url="$newChatUrl/abc"
$prompt='unique task'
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
        if($busy){@{Current=@{Name='Stop response'}}}
        return
    }
    $count=$frames[[math]::Min($script:frame++, $frames.Count-1)]
    for($n=0;$n -lt $count;$n++){@{Current=@{Name='More options'};Index=$n}}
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
