package service

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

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
	abs, err := filepath.Abs("gemini_desktop.ps1")
	if err != nil {
		t.Fatal(err)
	}
	quoted := "'" + strings.ReplaceAll(abs, "'", "''") + "'"
	check := "$ErrorActionPreference='Stop'\n" +
		"$source=[IO.File]::ReadAllText(" + quoted + ",[Text.Encoding]::UTF8)\n" +
		"$tokens=$null; $errors=$null\n" +
		"$ast=[System.Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)\n" +
		"if($errors -and $errors.Count){throw 'script parse errors'}\n" +
		"$fns=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-EmptyEditor'},$true))\n" +
		"if($fns.Count -ne 1){throw 'missing Test-EmptyEditor'}\n" +
		"Invoke-Expression $fns[0].Extent.Text\n" +
		`function Expect($name,$actual,$expected){if($actual -ne $expected){throw "$name actual=$actual expected=$expected"}}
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
Write-Output 'placeholder checks passed'
`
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
		t.Fatalf("placeholder helper check failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "placeholder checks passed") {
		t.Fatalf("placeholder helper check produced unexpected output:\n%s", out)
	}
}
