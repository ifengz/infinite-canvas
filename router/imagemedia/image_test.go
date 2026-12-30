package imagemedia

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/router"
	"github.com/tigerowo/infinite-canvas/service"
	"golang.org/x/net/webdav"
)

func TestArchiveProcessRestart(t *testing.T) {
	phase := os.Getenv("IMAGE_ARCHIVE_TEST_PHASE")
	if phase == "" {
		dir := t.TempDir()
		binary, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		for _, step := range []string{"interrupt", "resume"} {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			command := exec.CommandContext(ctx, binary, "-test.run=^TestArchiveProcessRestart$")
			command.Dir = dir
			command.Env = append(os.Environ(), "IMAGE_ARCHIVE_TEST_PHASE="+step)
			output, err := command.CombinedOutput()
			cancel()
			if step == "interrupt" && command.ProcessState != nil && command.ProcessState.ExitCode() == 42 {
				continue
			}
			if step == "interrupt" || err != nil {
				for _, line := range strings.Split(string(output), "\n") {
					if strings.Contains(line, "image_test.go:") {
						t.Log(line)
					}
				}
				t.Fatalf("archive child %s: %v", step, err)
			}
		}
		t.Log("process exited during PUT, disk SQLite reopened, original server gone, verified original bytes")
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: "archive.db", AILogDir: t.TempDir(), JWTSecret: rand.Text()}
	var original bytes.Buffer
	if err := png.Encode(&original, image.NewRGBA(image.Rect(0, 0, 24, 16))); err != nil {
		t.Fatal(err)
	}
	dav := &webdav.Handler{FileSystem: webdav.NewMemFS(), LockSystem: webdav.NewMemLS()}
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/original.png" {
			if phase == "interrupt" {
				writer.Write(original.Bytes())
			} else {
				writer.WriteHeader(http.StatusGone)
			}
			return
		}
		if phase == "interrupt" && request.Method == "PUT" {
			os.Exit(42)
		}
		dav.ServeHTTP(writer, request)
	}))
	defer server.Close()
	service.SafeProxyHTTPClient().Transport = server.Client().Transport
	settings := model.Settings{}
	settings.Private.Storage = model.PrivateStorageSetting{AllowUserGlobalProvider: true, AutoSyncAllAssets: true, Providers: []model.StorageProvider{{ID: "disk", Type: "webdav", Enabled: true, Endpoint: server.URL, Username: "fixture", Password: rand.Text(), AllowPrivateNetwork: true}}}
	if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	database, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	if phase == "interrupt" {
		if err := database.Create(&model.User{ID: "owner", Username: "fixture", Role: model.UserRoleUser}).Error; err != nil {
			t.Fatal(err)
		}
		task := model.CanvasImageTask{ID: "restart", UserID: "owner", Status: "running"}
		if _, err := repository.SaveCanvasImageTask(task); err != nil {
			t.Fatal(err)
		}
		task.Status, task.ImageURL = "completed", server.URL+"/original.png"
		if err := service.CompleteCanvasImageTask(context.Background(), task); err != nil {
			t.Fatal(err)
		}
	} else {
		update := database.Model(&model.ImageArchive{}).Where("task_id = ? AND status = ? AND next_at > ?", "restart", "pending", time.Now().UnixMilli()).Update("next_at", 0)
		if update.Error != nil || update.RowsAffected != 1 {
			t.Fatal("missing lease on restart", update.Error)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	wait := service.StartImageArchives(ctx)
	defer wait()
	defer cancel()
	for ctx.Err() == nil {
		jobs, err := repository.ImageArchives([]string{"restart"})
		if err != nil || len(jobs) != 1 || jobs[0].Error != "" {
			t.Fatal("failed restart", jobs, err)
		}
		if jobs[0].Status == "ready" {
			data, _, err := service.AdminCanvasImageFile("restart", 0)
			if err != nil || !bytes.Equal(data, original.Bytes()) {
				t.Fatal("incorrect restored image", err)
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("worker timed out")
}

func TestImageArchive(t *testing.T) {
	t.Chdir(t.TempDir())
	gin.SetMode(gin.TestMode)
	gin.DefaultWriter = io.Discard
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:", AILogDir: t.TempDir(), JWTSecret: rand.Text(), JWTExpireHours: 1}
	photo := image.NewRGBA(image.Rect(0, 0, 640, 400))
	for index := 0; index < len(photo.Pix); index += 4 {
		pixel := index / 4
		photo.Pix[index] = byte(pixel % 640 * 255 / 640)
		photo.Pix[index+1] = byte(pixel / 640 * 255 / 400)
		photo.Pix[index+2] = byte(pixel%640 ^ (pixel / 640))
		photo.Pix[index+3] = 255
	}
	var original bytes.Buffer
	if err := png.Encode(&original, photo); err != nil {
		t.Fatal(err)
	}
	var expired atomic.Bool
	var simultaneous atomic.Int32
	startedRead := make(chan struct{})
	var second bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.NoCompression}
	if err := encoder.Encode(&second, photo.SubImage(image.Rect(0, 0, 320, 320))); err != nil {
		t.Fatal(err)
	}
	var active, peak, writes atomic.Int32
	var nativeCalls atomic.Int32
	var nativeFirstHasMask atomic.Bool
	var nativeSecondHasMask atomic.Bool
	var nativeSecondPrompt atomic.Value
	var nativeSecondImg atomic.Value
	nativeBlue := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for i := range 64 {
		nativeBlue.Pix[i*4+2], nativeBlue.Pix[i*4+3] = 255, 255
	}
	var nativeBlueBuf bytes.Buffer
	if err := png.Encode(&nativeBlueBuf, nativeBlue); err != nil {
		t.Fatal(err)
	}
	var corrupt atomic.Bool
	var unavailable atomic.Bool
	corrupt.Store(true)
	dav := &webdav.Handler{FileSystem: webdav.NewMemFS(), LockSystem: webdav.NewMemLS()}
	storage := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Method == "PUT" {
			writes.Add(1)
		}
		if request.Method == "GET" && unavailable.Load() {
			writer.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		if request.Method == "GET" && corrupt.Load() {
			writer.Write(second.Bytes())
			return
		}
		dav.ServeHTTP(writer, request)
	}))
	defer storage.Close()
	var downloads, generations, edits, slowReads atomic.Int32
	editStarted, editCancelled := make(chan struct{}), make(chan struct{})
	partialStarted, partialCancelled := make(chan struct{}), make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/slow.png":
			writer.Header().Set("Access-Control-Allow-Origin", "*")
			slowReads.Add(1)
			time.Sleep(10500 * time.Millisecond)
			writer.Write(original.Bytes())
		case "/v1/chat/completions":
			var chat struct {
				Messages []struct {
					Role    string
					Content json.RawMessage
				}
			}
			if json.NewDecoder(request.Body).Decode(&chat) != nil || len(chat.Messages) == 0 {
				writer.WriteHeader(http.StatusBadRequest)
				return
			}
			last := chat.Messages[len(chat.Messages)-1]
			writer.Header().Set("Content-Type", "application/json")
			if last.Role != "user" {
				io.WriteString(writer, `{"choices":[{"message":{"role":"assistant","content":"已创建图片节点"},"finish_reason":"stop"}]}`)
				return
			}
			tool := "generate_image"
			sources := []string{}
			if _, ref, found := strings.Cut(string(last.Content), "→ 节点 "); found && bytes.Contains(last.Content, []byte("image_url")) {
				tool = "edit_image"
				id, _, _ := strings.Cut(ref, "（")
				sources = append(sources, id)
			}
			params := map[string]any{"prompt": "测试商品图", "sourceNodeIds": sources}
			if len(sources) > 0 && bytes.Contains(last.Content, []byte("校验中心区域")) {
				tool = "edit_image_region"
				params = map[string]any{"nodeId": sources[0], "prompt": "测试中心区域", "regions": []map[string]float64{{"x": 0.4, "y": 0.4, "width": 0.2, "height": 0.2}}}
			}
			args, err := json.Marshal(params)
			if err != nil {
				t.Error(err)
				return
			}
			t.Log("browser agent tool", tool)
			fmt.Fprintf(writer, `{"choices":[{"message":{"role":"assistant","tool_calls":[{"id":"call_%d","type":"function","function":{"name":%q,"arguments":%q}}]},"finish_reason":"tool_calls"}]}`, len(chat.Messages), tool, args)
		case "/v1/images/edits":
			edits.Add(1)
			if strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
				var body map[string]any
				if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
					t.Error(err)
					return
				}
				if body["prompt"] == "cancel-edit" {
					close(editStarted)
					select {
					case <-request.Context().Done():
						close(editCancelled)
					case <-time.After(3 * time.Second):
					}
					return
				}
				if body["prompt"] == "partial-edit" {
					writer.Header().Set("Content-Type", "application/json")
					io.WriteString(writer, `{"data":[`)
					writer.(http.Flusher).Flush()
					close(partialStarted)
					<-request.Context().Done()
					close(partialCancelled)
					return
				}
				if body["localEdit"] != nil || body["prompt"] != "mask-test" {
					t.Error("incorrect JSON edit body")
				}
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/stored.png"}]}`, request.Host)
				return
			}
			if strings.Contains(request.FormValue("prompt"), "native-fallback-e2e") {
				attempt := nativeCalls.Add(1)
				files := request.MultipartForm.File
				hasMask := len(files["mask"]) > 0
				var imgBytes []byte
				if len(files["image"]) == 1 {
					f, err := files["image"][0].Open()
					if err != nil {
						t.Error(err)
					} else {
						imgBytes, _ = io.ReadAll(f)
						f.Close()
					}
				}
				for _, key := range []string{"_canvas_original", "_canvas_mask", "_canvas_marked_fallback"} {
					if len(files[key]) != 0 {
						t.Errorf("private file %s leaked on attempt %d", key, attempt)
					}
				}
				if attempt == 1 {
					nativeFirstHasMask.Store(hasMask)
					writer.Header().Set("Content-Type", "application/json")
					writer.WriteHeader(http.StatusBadRequest)
					io.WriteString(writer, `{"error":{"message":"Unsupported parameter: mask"}}`)
					return
				}
				nativeSecondHasMask.Store(hasMask)
				nativeSecondPrompt.Store(request.FormValue("prompt"))
				nativeSecondImg.Store(imgBytes)
				writer.Header().Set("Content-Type", "application/json")
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/native-blue.png"}]}`, request.Host)
				return
			}
			if strings.Contains(request.FormValue("prompt"), "蓝色高亮覆盖区域") {
				if request.MultipartForm == nil || len(request.MultipartForm.File) != 1 || len(request.MultipartForm.File["image"]) != 1 {
					t.Error("private mask or original leaked to upstream")
				}
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/stored.png"}]}`, request.Host)
				return
			}
			switch request.FormValue("prompt") {
			case "截断 @图片1":
				writer.Header().Set("Content-Length", "100")
				io.WriteString(writer, "{")
			case "断开 @图片1":
				panic(http.ErrAbortHandler)
			case "过大 @图片1":
				writer.WriteHeader(http.StatusRequestEntityTooLarge)
			case "空响应 @图片1":
				writer.WriteHeader(http.StatusOK)
			case "坏响应 @图片1":
				io.WriteString(writer, "{")
			default:
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/slow.png"}]}`, request.Host)
			}
		case "/simultaneous.png":
			if simultaneous.Add(1) == 1 {
				close(startedRead)
			}
			time.Sleep(250 * time.Millisecond)
			writer.Write(original.Bytes())
		case "/batch.png", "/second.png":
			current := active.Add(1)
			defer active.Add(-1)
			for previous := peak.Load(); current > previous && !peak.CompareAndSwap(previous, current); previous = peak.Load() {
			}
			time.Sleep(100 * time.Millisecond)
			if expired.Load() {
				writer.WriteHeader(http.StatusGone)
			} else if request.URL.Path == "/second.png" {
				writer.Write(second.Bytes())
			} else {
				writer.Write(original.Bytes())
			}
		case "/v1/images/generations":
			generation := generations.Add(1)
			writer.Header().Set("Content-Type", "application/json")
			if generation > 2 && os.Getenv("IMAGE_ARCHIVE_BROWSER_PASSWORD") != "" {
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/stored.png"}]}`, request.Host)
				return
			}
			if generation == 2 {
				fmt.Fprintf(writer, `{"data":[{"url":"http://%s/batch.png"},{"url":"http://%s/second.png"}]}`, request.Host, request.Host)
				return
			}
			fmt.Fprintf(writer, `{"data":[{"url":"http://%s/result.png"}]}`, request.Host)
		case "/result.png":
			downloads.Add(1)
			if expired.Load() {
				writer.WriteHeader(http.StatusGone)
				return
			}
			writer.Header().Set("Content-Type", "image/png")
			writer.Write(original.Bytes())
		case "/invalid.png":
			writer.Header().Set("Content-Type", "image/png")
			io.WriteString(writer, "<html>login required</html>")
		case "/native-blue.png":
			writer.Header().Set("Content-Type", "image/png")
			writer.Write(nativeBlueBuf.Bytes())
		case "/stored.png":
			writer.Header().Set("Access-Control-Allow-Origin", "*")
			writer.Header().Set("Content-Type", "image/png")
			writer.Write(original.Bytes())
		default:
			http.NotFound(writer, request)
		}
	}))
	defer upstream.Close()
	client := service.SafeProxyHTTPClient()
	previous := client.Transport
	client.Transport = upstream.Client().Transport
	defer func() { client.Transport = previous }()
	settings := model.Settings{}
	settings.Private.Storage = model.PrivateStorageSetting{AllowUserGlobalProvider: true, AutoSyncAllAssets: true, Providers: []model.StorageProvider{{ID: rand.Text(), Type: "webdav", Enabled: true, Endpoint: storage.URL, Username: "test", Password: rand.Text(), AllowPrivateNetwork: true}}}
	allowed := true
	settings.Public.ModelChannel.AllowUserRemoteChannel = &allowed
	settings.Public.ModelChannel.DefaultImageModel = "gpt-image-2.6"
	settings.Private.Channels = []model.ModelChannel{{ID: "fixture", Name: "E2E", Enabled: true, Models: []string{"gpt-image-2.6"}, BaseURL: upstream.URL, APIKey: rand.Text()}}
	if os.Getenv("IMAGE_ARCHIVE_BROWSER_PASSWORD") != "" {
		settings.Public.ModelChannel.DefaultTextModel = "gpt-4o"
		settings.Private.Channels[0].Models = append(settings.Private.Channels[0].Models, "gpt-4o")
	}
	if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	database, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection, err := database.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection.SetMaxOpenConns(1)
	t.Cleanup(func() {
		if err := database.Where("task_id IN (?)", database.Model(&model.CanvasImageTask{}).Select("id").Where("user_display_name = ?", "operator")).Delete(&model.ImageArchive{}).Error; err != nil {
			t.Error(err)
		}
		if err := database.Where("user_display_name = ?", "operator").Delete(&model.CanvasImageTask{}).Error; err != nil {
			t.Error(err)
		}
		if err := database.Where("username IN ?", []string{"operator", "reviewer"}).Delete(&model.User{}).Error; err != nil {
			t.Error(err)
		}
	})
	password := rand.Text()
	if value := os.Getenv("IMAGE_ARCHIVE_BROWSER_PASSWORD"); value != "" {
		password = value
	}
	for name, role := range map[string]model.UserRole{"operator": model.UserRoleUser, "reviewer": model.UserRoleAdmin} {
		if _, err := service.SaveUser(model.User{Username: name, Role: role, Credits: 100}, password); err != nil {
			t.Fatal(err)
		}
	}
	api := router.New()
	server := httptest.NewServer(api)
	defer server.Close()
	call := func(method, path, body, token string, result any) {
		t.Helper()
		request, err := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Authorization", "Bearer "+token)
		response, err := server.Client().Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var envelope struct {
			Code int
			Msg  string
			Data json.RawMessage
		}
		if err := json.NewDecoder(response.Body).Decode(&envelope); err != nil || response.StatusCode != 200 || envelope.Code != 0 {
			t.Fatalf("%s: HTTP %d code %d %s %v", path, response.StatusCode, envelope.Code, envelope.Msg, err)
		}
		if err := json.Unmarshal(envelope.Data, result); err != nil {
			t.Fatal(err)
		}
	}
	var user, admin model.AuthSession
	call("POST", "/api/auth/login", fmt.Sprintf(`{"username":"operator","password":%q}`, password), "", &user)
	call("POST", "/api/auth/login", fmt.Sprintf(`{"username":"reviewer","password":%q}`, password), "", &admin)
	var task struct{ ID, Status string }
	started := time.Now()
	call("POST", "/api/v1/canvas/image-tasks", `{"source":"image","channelId":"fixture","prompt":"颜色校验图","request":{"model":"gpt-image-2.6","prompt":"颜色校验图"}}`, user.Token, &task)
	deadline := time.Now().Add(10 * time.Second)
	for task.Status != "completed" {
		if time.Now().After(deadline) || task.Status == "failed" {
			t.Fatalf("generation status: %s", task.Status)
		}
		time.Sleep(20 * time.Millisecond)
		call("GET", "/api/v1/canvas/image-tasks/"+task.ID, "", user.Token, &task)
	}
	if downloads.Load() != 0 || writes.Load() != 0 {
		t.Fatal("generation waited for archive I/O")
	}
	t.Logf("generation visible after %v with worker stopped, zero archive I/O", time.Since(started))
	await := func(id, status string, count, attempts int) []model.ImageArchive {
		t.Helper()
		until := time.Now().Add(16 * time.Second)
		for {
			jobs, err := repository.ImageArchives([]string{id})
			if err != nil || len(jobs) != count {
				t.Fatalf("expected %d jobs, got %d: %v", count, len(jobs), err)
			}
			ok := true
			for index, job := range jobs {
				ok = ok && job.Position == index && job.Status == status && job.Attempts == attempts
			}
			if ok {
				return jobs
			}
			if time.Now().After(until) {
				t.Fatalf("expected %s, got %+v", status, jobs)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	await(task.ID, "pending", 1, 0)
	start := func() func() {
		ctx, cancel := context.WithCancel(context.Background())
		wait := service.StartImageArchives(ctx)
		return func() { cancel(); wait() }
	}
	stop := start()
	defer stop()
	failed := await(task.ID, "pending", 1, 1)[0]
	stop()
	if failed.Error != "WebDAV 内容校验失败" || failed.ObjectID != "" || failed.NextAt <= time.Now().UnixMilli() {
		t.Fatalf("bad retry state %+v", failed)
	}
	expired.Store(true)
	corrupt.Store(false)
	if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", task.ID).Update("next_at", 0).Error; err != nil {
		t.Fatal(err)
	}
	stop = start()
	defer stop()
	ready := await(task.ID, "ready", 1, 2)[0]
	// 归档就绪后，用户侧任务接口直接给归档地址并带回上游原链接：画布据此把还指着临时链接的节点换过来。
	type served struct {
		ID         string
		URL        string   `json:"url"`
		ImageURL   string   `json:"image_url"`
		ImageURLs  []string `json:"image_urls"`
		SourceURLs []string `json:"source_urls"`
		StorageKey string   `json:"storageKey"`
	}
	var single served
	call("GET", "/api/v1/canvas/image-tasks/"+task.ID, "", user.Token, &single)
	if single.ImageURL != "/api/files/"+ready.ObjectID+"/content" || single.URL != single.ImageURL || single.StorageKey != "server:"+ready.ObjectID || len(single.SourceURLs) != 1 || single.SourceURLs[0] != upstream.URL+"/result.png" {
		t.Fatalf("archived result not served to its owner: %+v", single)
	}
	ctx := service.WithUser(context.Background(), user.User)
	shared, err := service.UploadStorageObjectWithProvider(ctx, "same.png", "image/png", original.Bytes(), nil)
	if err != nil || shared.ID != ready.ObjectID || writes.Load() != 2 {
		t.Fatal("duplicate upload", err, writes.Load())
	}
	if err := service.DeleteStorageObject(ctx, shared.ID, nil); err != nil {
		t.Fatal(err)
	}
	if err := service.DeleteUserCanvasImageTask(user.User.ID, task.ID); err != nil {
		t.Fatal(err)
	}
	check := func(id, kind string, width, height int) {
		t.Helper()
		response, err := server.Client().Get(server.URL + "/api/image-tasks/" + id + "/" + kind)
		if err != nil {
			t.Error(err)
			return
		}
		defer response.Body.Close()
		data, err := io.ReadAll(response.Body)
		if err != nil || !strings.HasPrefix(response.Header.Get("Content-Type"), "image/") {
			t.Errorf("%s: HTTP %d %s, downloads=%d err=%v", kind, response.StatusCode, response.Header.Get("Content-Type"), downloads.Load(), err)
			return
		}
		decoded, _, err := image.Decode(bytes.NewReader(data))
		if err != nil || decoded.Bounds() != image.Rect(0, 0, width, height) || (kind == "image" && !bytes.Equal(data, original.Bytes())) {
			t.Errorf("invalid %s: %v", kind, err)
		}
	}
	for range 3 {
		var list model.CanvasImageTaskList
		call("GET", "/api/admin/image-tasks", "", admin.Token, &list)
		if list.Total != 1 || len(list.Items) != 1 || len(list.Items[0].Archives) != 1 || list.Items[0].Archives[0].Status != "ready" || list.Items[0].ID != task.ID || list.Items[0].UserID != user.User.ID || !list.Items[0].HasImage || strings.HasPrefix(list.Items[0].ImageURL, "data:") {
			t.Fatal("wrong task, owner or list payload")
		}
		check(task.ID, "thumb", 160, 100)
		check(task.ID, "image", 640, 400)
	}
	if generations.Load() != 1 || downloads.Load() != 1 {
		t.Fatalf("got %d generations and %d downloads", generations.Load(), downloads.Load())
	}
	t.Logf("3 reads after expiry: generations=1 downloads=1 original sha256=%x", sha256.Sum256(original.Bytes()))
	legacy := model.CanvasImageTask{ID: rand.Text(), UserID: user.User.ID, UserDisplayName: user.User.Username, Status: "completed", ImageURL: upstream.URL + "/result.png", Prompt: "历史图片"}
	legacy.ImageURLs = []string{legacy.ImageURL, upstream.URL + "/other.png"}
	if _, err := repository.SaveCanvasImageTask(legacy); err != nil {
		t.Fatal(err)
	}
	expired.Store(false)
	var readers sync.WaitGroup
	for range 2 {
		readers.Go(func() { check(legacy.ID, "thumb", 160, 100) })
		readers.Go(func() { check(legacy.ID, "image", 640, 400) })
	}
	readers.Wait()
	expired.Store(true)
	for range 3 {
		check(legacy.ID, "image", 640, 400)
	}
	saved, found, err := repository.GetAdminCanvasImageTask(legacy.ID)
	if err != nil || !found || downloads.Load() != 2 || !strings.HasPrefix(saved.ImageURL, "data:image/png;") || len(saved.ImageURLs) != 2 || saved.ImageURLs[0] != saved.ImageURL || saved.ImageURLs[1] != legacy.ImageURLs[1] || saved.Bytes != int64(original.Len()) {
		t.Fatalf("incorrect backfill: downloads=%d, err=%v", downloads.Load(), err)
	}
	invalid := model.CanvasImageTask{ID: "invalid", UserID: user.User.ID, UserDisplayName: user.User.Username, Status: "completed", ImageURL: upstream.URL + "/invalid.png", Prompt: "无效的历史图片"}
	if _, err := repository.SaveCanvasImageTask(invalid); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		response, err := server.Client().Get(server.URL + "/api/image-tasks/invalid/thumb")
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusBadGateway || response.Header.Get("Cache-Control") != "no-store" {
			t.Fatal("invalid media served or cached as success")
		}
	}
	saved, found, err = repository.GetAdminCanvasImageTask(invalid.ID)
	if err != nil || !found || saved.ImageURL != invalid.ImageURL {
		t.Fatal("invalid HTML replaced original URL", err)
	}
	t.Log("historical multi-image record: 1 download, 3 previews; invalid content rejected twice")
	project := rand.Text()
	objectID := rand.Text()
	foreignID := rand.Text()
	for id, owner := range map[string]string{objectID: user.User.ID, foreignID: admin.User.ID} {
		if _, err := repository.SaveStorageObject(model.StorageObject{ID: id, CreatedBy: owner, MimeType: "image/png", Bytes: int64(original.Len()), PublicURL: upstream.URL + "/stored.png"}); err != nil {
			t.Fatal(err)
		}
	}
	seed := func(source, node string) string {
		id := "client_image_task_" + rand.Text()
		_, err := repository.SaveCanvasImageTask(model.CanvasImageTask{ID: id, UserID: user.User.ID, UserDisplayName: "operator", Status: "completed", Source: source, SourceID: project, NodeID: node, ImageURL: upstream.URL + "/result.png", Prompt: "Recovery-" + node, CreatedAt: time.Now().UTC().Format(time.RFC3339)})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	canvas := seed("canvas", "canvas")
	workbench := seed("image-workbench", "workbench")
	foreign := seed("canvas", "foreign")
	stale := seed("canvas", "stale")
	reference := seed("image-workbench", "reference")
	data := fmt.Sprintf(`{"nodes":[{"id":"canvas","metadata":{"imageTaskResultId":%q,"storageKey":"server:%s"}},{"id":"foreign","metadata":{"imageTaskResultId":%q,"storageKey":"server:%s"}},{"id":"stale","metadata":{"imageTaskResultId":"replaced","storageKey":"server:%s"}}]}`, canvas, objectID, foreign, foreignID, objectID)
	if err := database.Create(&model.CanvasProject{UserID: user.User.ID, ID: project, ProjectData: data}).Error; err != nil {
		t.Fatal(err)
	}
	for id, field := range map[string]string{workbench: "images", reference: "references"} {
		payload := fmt.Sprintf(`{%q:[{"storageKey":"server:%s"}]}`, field, objectID)
		if err := database.Create(&model.ImageGenerationLog{ID: rand.Text(), UserID: user.User.ID, TaskID: id, PayloadJSON: payload}).Error; err != nil {
			t.Fatal(err)
		}
	}
	before := downloads.Load()
	for _, id := range []string{canvas, workbench} {
		for range 3 {
			check(id, "thumb", 160, 100)
			check(id, "image", 640, 400)
		}
		saved, found, err := repository.GetAdminCanvasImageTask(id)
		if err != nil || !found || saved.StorageKey != "" || saved.ImageURL != upstream.URL+"/result.png" || downloads.Load() != before {
			t.Fatal("recovery rewrote the task or fetched the expired URL", err)
		}
	}
	for _, id := range []string{foreign, stale, reference} {
		response, err := server.Client().Get(server.URL + "/api/image-tasks/" + id + "/image")
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusBadGateway {
			t.Fatal("returned unrelated object", id)
		}
	}
	t.Log("canvas and workbench: 3 reads each, no upstream requests or task changes; foreign, stale and reference-only excluded")
	stop()
	expired.Store(false)
	batch := model.CanvasImageTask{ID: "wf-image-" + rand.Text(), UserID: user.User.ID, UserDisplayName: "operator", Status: "running", Source: "canvas", SourceID: project, Prompt: "多图归档校验", CreatedAt: time.Now().Add(time.Second).UTC().Format(time.RFC3339)}
	if _, err := repository.SaveCanvasImageTask(batch); err != nil {
		t.Fatal(err)
	}
	urls := []string{upstream.URL + "/batch.png", upstream.URL + "/second.png", upstream.URL + "/batch.png"}
	for index := range 2 {
		changed, _, _, _, err := repository.CompleteWorkflowTask(batch.ID, "completed", urls, "", nil)
		if err != nil || changed != (index == 0) {
			t.Fatal("workflow replay", err)
		}
	}
	if err := database.Where("id = ? AND user_id = ?", project, user.User.ID).Delete(&model.CanvasProject{}).Error; err != nil {
		t.Fatal(err)
	}
	stop = start()
	defer stop()
	jobs := await(batch.ID, "ready", 3, 1)
	expired.Store(true)
	if jobs[0].ObjectID != shared.ID || jobs[2].ObjectID != shared.ID || jobs[1].ObjectID == shared.ID || writes.Load() != 3 || peak.Load() != 2 {
		t.Fatalf("wrong objects or concurrency: %+v writes=%d peak=%d", jobs, writes.Load(), peak.Load())
	}
	for range 3 {
		check(batch.ID, "thumb", 160, 100)
		check(batch.ID, "thumb?position=1", 160, 160)
		check(batch.ID, "image?position=1", 320, 320)
		check(batch.ID, "image?position=2", 640, 400)
	}
	t.Log("workflow replay, deleted canvas, 3 positions, 2 distinct files, peak=2; corrupt readback and restart recovered")
	stop()
	expired.Store(false)
	var multi struct{ ID, Status string }
	call("POST", "/api/v1/canvas/image-tasks", `{"source":"image-workbench","channelId":"fixture","prompt":"工作台双图","request":{"model":"gpt-image-2.6","prompt":"工作台双图","n":2}}`, user.Token, &multi)
	deadline = time.Now().Add(10 * time.Second)
	for multi.Status != "completed" {
		if time.Now().After(deadline) || multi.Status == "failed" {
			t.Fatalf("batch generation status: %s", multi.Status)
		}
		time.Sleep(20 * time.Millisecond)
		call("GET", "/api/v1/canvas/image-tasks/"+multi.ID, "", user.Token, &multi)
	}
	await(multi.ID, "pending", 2, 0)
	staleLease, claimed, err := repository.ClaimImageArchive()
	if err != nil || !claimed || staleLease.TaskID != multi.ID {
		t.Fatal("claim", err)
	}
	if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", multi.ID).Update("next_at", 0).Error; err != nil {
		t.Fatal(err)
	}
	if err := repository.FinishImageArchive(staleLease, 0); err == nil {
		t.Fatal("stale lease accepted")
	}
	stop = start()
	defer stop()
	await(multi.ID, "ready", 2, 1)
	stop()
	// 多图任务：每个位置都换成自己的归档地址，原链接按位置带回；批量接口同样处理。
	multiJobs, err := repository.ImageArchives([]string{multi.ID})
	if err != nil || len(multiJobs) != 2 {
		t.Fatalf("archive jobs: %d %v", len(multiJobs), err)
	}
	var status []served
	call("POST", "/api/v1/canvas/image-tasks/status", fmt.Sprintf(`{"ids":[%q]}`, multi.ID), user.Token, &status)
	if len(status) != 1 || status[0].ImageURL != "/api/files/"+multiJobs[0].ObjectID+"/content" || len(status[0].ImageURLs) != 2 || status[0].ImageURLs[1] != "/api/files/"+multiJobs[1].ObjectID+"/content" || status[0].StorageKey != "server:"+multiJobs[0].ObjectID || len(status[0].SourceURLs) != 2 || status[0].SourceURLs[0] != upstream.URL+"/batch.png" || status[0].SourceURLs[1] != upstream.URL+"/second.png" {
		t.Fatalf("batch status not serving archived results: %+v", status)
	}
	expired.Store(true)
	check(multi.ID, "image", 640, 400)
	check(multi.ID, "image?position=1", 320, 320)
	broken := model.CanvasImageTask{ID: rand.Text(), UserID: user.User.ID, UserDisplayName: "operator", Status: "running", Prompt: "归档失败校验"}
	if _, err := repository.SaveCanvasImageTask(broken); err != nil {
		t.Fatal(err)
	}
	broken.Status, broken.ImageURL = "completed", upstream.URL+"/invalid.png"
	for range 2 {
		if err := service.CompleteCanvasImageTask(ctx, broken); err != nil {
			t.Fatal(err)
		}
	}
	for attempt := 1; attempt <= 5; attempt++ {
		if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", broken.ID).Update("next_at", 0).Error; err != nil {
			t.Fatal(err)
		}
		stop = start()
		defer stop()
		status := "pending"
		if attempt == 5 {
			status = "failed"
		}
		await(broken.ID, status, 1, attempt)
		stop()
	}
	if _, claimed, err := repository.ClaimImageArchive(); err != nil || claimed || generations.Load() != 2 || writes.Load() != 3 {
		t.Fatal("unexpected regeneration, upload or retry", err)
	}
	t.Log("workbench 2 positions, stale lease rejected, failure stopped after 5 attempts; 2 generation requests total")
	newResult := func(source string) string {
		t.Helper()
		result := model.CanvasImageTask{ID: rand.Text(), UserID: user.User.ID, UserDisplayName: "operator", Status: "running", Source: "image-workbench"}
		if _, err := repository.SaveCanvasImageTask(result); err != nil {
			t.Fatal(err)
		}
		result.Status, result.ImageURL = "completed", source
		if err := service.CompleteCanvasImageTask(ctx, result); err != nil {
			t.Fatal(err)
		}
		return result.ID
	}
	runAttempt := func(id, status string, attempt int) model.ImageArchive {
		t.Helper()
		if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", id).Update("next_at", 0).Error; err != nil {
			t.Fatal(err)
		}
		shutdown := start()
		defer shutdown()
		return await(id, status, 1, attempt)[0]
	}
	object, err := repository.GetStorageObject(shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"missing", "corrupt", "upload-missing", "upload-corrupt"} {
		key := "/" + strings.TrimLeft(object.ObjectKey, "/")
		if strings.HasSuffix(mode, "missing") {
			if err := dav.FileSystem.RemoveAll(ctx, key); err != nil {
				t.Fatal(err)
			}
		} else {
			file, err := dav.FileSystem.OpenFile(ctx, key, os.O_WRONLY|os.O_TRUNC, 0600)
			if err != nil {
				t.Fatal(err)
			}
			_, err = file.Write(second.Bytes())
			if closeErr := file.Close(); err != nil || closeErr != nil {
				t.Fatal(err, closeErr)
			}
		}
		beforeWrites := writes.Load()
		if strings.HasPrefix(mode, "upload-") {
			repaired, err := service.UploadStorageObjectWithProvider(ctx, "same.png", "image/png", original.Bytes(), nil)
			if err != nil || repaired.ID != shared.ID || writes.Load() != beforeWrites+1 {
				t.Fatal("failed upload repair", mode, err)
			}
			check(task.ID, "image", 640, 400)
			continue
		}
		id := newResult(upstream.URL + "/stored.png")
		if job := runAttempt(id, "ready", 1); job.ObjectID != shared.ID || writes.Load() != beforeWrites+1 {
			t.Fatal("failed repair", mode, job)
		}
		check(task.ID, "image", 640, 400)
	}
	t.Log("missing and corrupt WebDAV files repaired in place, one PUT each")
	beforeWrites, beforeDownloads := writes.Load(), downloads.Load()
	unavailable.Store(true)
	if _, err := service.UploadStorageObjectWithProvider(ctx, "same.png", "image/png", original.Bytes(), nil); err == nil || writes.Load() != beforeWrites {
		t.Fatal("unavailable archive must not be reused or overwritten")
	}
	expired.Store(false)
	longFailure := newResult(upstream.URL + "/result.png")
	for attempt := 1; attempt <= 5; attempt++ {
		job := runAttempt(longFailure, "pending", attempt)
		expired.Store(true)
		if job.Error != "WebDAV 回读失败" || (attempt == 5 && job.NextAt < time.Now().Add(59*time.Minute).UnixMilli()) {
			t.Fatal("incorrect outage state", job)
		}
	}
	check(longFailure, "image", 640, 400)
	unavailable.Store(false)
	if job := runAttempt(longFailure, "ready", 6); job.ObjectID != shared.ID || downloads.Load() != beforeDownloads+1 || writes.Load() != beforeWrites {
		t.Fatal("outage caused a duplicate download or unsafe write", job)
	}
	t.Log("503 through attempt 5, still readable, attempt 6 recovered without PUT or source refetch")
	concurrent := newResult(upstream.URL + "/simultaneous.png")
	stop = start()
	defer stop()
	select {
	case <-startedRead:
	case <-time.After(5 * time.Second):
		t.Fatal("worker never fetched the source")
	}
	check(concurrent, "image", 640, 400)
	await(concurrent, "ready", 1, 1)
	stop()
	if simultaneous.Load() != 1 {
		t.Fatal("worker and preview downloaded the same source twice")
	}
	unavailable.Store(true)
	limit := newResult(upstream.URL + "/stored.png")
	runAttempt(limit, "pending", 1)
	files, err := filepath.Glob(filepath.Join("data", "image-archive", "*"))
	if err != nil || len(files) != 1 {
		t.Fatal("unexpected staging files", files, err)
	}
	old := time.Now().Add(-25 * time.Hour)
	if err := os.Chtimes(files[0], old, old); err != nil {
		t.Fatal(err)
	}
	if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", limit).Update("attempts", 4).Error; err != nil {
		t.Fatal(err)
	}
	if job := runAttempt(limit, "failed", 5); job.NextAt < time.Now().Add(59*time.Minute).UnixMilli() {
		t.Fatal("failed archive recovery started too early", job)
	}
	if _, err := os.Stat(files[0]); !os.IsNotExist(err) {
		t.Fatal("expired staging file retained", err)
	}
	unavailable.Store(false)
	t.Log("worker and preview shared one download; expired staged copy removed after final attempt")
	setSync := func(enabled bool) {
		t.Helper()
		settings.Private.Storage.AutoSyncAllAssets = enabled
		if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
	}
	setSync(false)
	inlineID := newResult("data:image/png;base64," + base64.StdEncoding.EncodeToString(original.Bytes()))
	stopInline := start()
	defer stopInline()
	local := await(inlineID, "pending", 1, 1)[0]
	stopInline()
	inlineBytes, _, readErr := service.AdminCanvasImageFile(inlineID, 0)
	if local.Error != repository.ArchiveWaitingForWebDAV || local.ObjectID != "" || readErr != nil || !bytes.Equal(inlineBytes, original.Bytes()) {
		t.Fatal("inline original unavailable while sync disabled", local, readErr)
	}
	setSync(true)
	resumeStop := start()
	defer resumeStop()
	resumed := await(inlineID, "ready", 1, 2)[0]
	resumeStop()
	if resumed.ObjectID != shared.ID {
		t.Fatal("inline archive did not resume", resumed)
	}
	recovered := newResult(upstream.URL + "/result.png")
	payload := fmt.Sprintf(`{"images":[{"storageKey":"server:%s"}]}`, objectID)
	if err := database.Create(&model.ImageGenerationLog{ID: rand.Text(), UserID: user.User.ID, TaskID: recovered, PayloadJSON: payload}).Error; err != nil {
		t.Fatal(err)
	}
	if job := runAttempt(recovered, "ready", 1); job.ObjectID != shared.ID {
		t.Fatal("saved workbench result not recovered", job)
	}
	late := newResult(upstream.URL + "/result.png")
	if err := database.Model(&model.ImageArchive{}).Where("task_id = ?", late).Updates(map[string]any{"attempts": 5, "status": "failed", "next_at": 0}).Error; err != nil {
		t.Fatal(err)
	}
	if err := database.Create(&model.ImageGenerationLog{ID: rand.Text(), UserID: user.User.ID, TaskID: late, PayloadJSON: payload}).Error; err != nil {
		t.Fatal(err)
	}
	stop = start()
	defer stop()
	job := await(late, "ready", 1, 6)[0]
	stop()
	var restored served
	call("GET", "/api/v1/canvas/image-tasks/"+late, "", user.Token, &restored)
	if job.ObjectID != shared.ID || restored.StorageKey != "server:"+shared.ID || generations.Load() != 2 {
		t.Fatal("failed history not restored", job, restored.StorageKey, generations.Load())
	}
	check(late, "image", 640, 400)
	t.Log("legacy failure recovered at attempt 6, owner readback 640x400, zero regeneration")
	expired.Store(false)
	previewFirst := newResult(upstream.URL + "/result.png")
	reads := downloads.Load()
	check(previewFirst, "image", 640, 400)
	expired.Store(true)
	if job := runAttempt(previewFirst, "ready", 1); job.ObjectID != shared.ID || downloads.Load() != reads+1 {
		t.Fatal("preview did not preserve the only readable copy", job)
	}
	check(previewFirst, "image", 640, 400)
	t.Log("preview before worker: source expired, one download, original recovered byte for byte")
	webp := "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="
	valid := newResult(webp)
	runAttempt(valid, "ready", 1)
	check(valid, "image?position=0", 1, 1)
	truncated := newResult("data:image/webp;base64," + base64.StdEncoding.EncodeToString([]byte("RIFF\x00\x00\x00\x00WEBPVP")))
	if job := runAttempt(truncated, "pending", 1); job.ObjectID != "" || job.Error == "" {
		t.Fatal("truncated WebP accepted", job)
	}
	t.Log("expired source recovered from owned result; valid WebP decoded and truncated WebP rejected")
	paid := settings
	paid.Public.ModelChannel.ModelCosts = []model.ModelCost{{Model: "gpt-image-2.6", Credits: 2}}
	balance := func() float64 {
		account, found, err := repository.GetUserByID(user.User.ID)
		if err != nil || !found {
			t.Fatal("test account missing", err)
		}
		return account.Credits
	}
	t.Run("workbench reliability", func(t *testing.T) {
		if _, err := repository.SaveSettings(paid, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
		wantBalance := balance()
		request := httptest.NewRequest("POST", "/api/v1/canvas/image-tasks", nil)
		request.Header.Set("Content-Type", "multipart/form-data; boundary=large")
		request.Header.Set("Authorization", "Bearer "+user.Token)
		request.ContentLength = 96<<20 + 1
		recorder := httptest.NewRecorder()
		api.ServeHTTP(recorder, request)
		if !strings.Contains(recorder.Body.String(), "96 MiB") || edits.Load() != 0 {
			t.Fatal("large request reached upload or wrong error", recorder.Code)
		}
		t.Log("oversized form rejected before body read")
		for _, path := range []string{"/api/v1/images/edits", "/api/v1/canvas/image-tasks"} {
			for _, test := range []struct{ input, want string }{
				{`"image":""`, "参考图 1 为空"},
				{`"images":[{"image_url":"data:image/png;base64,iVBORw0KGgo="}]`, "图片头无效"},
				{`"contents":[{"parts":[{"inlineData":{"data":"AAAAIGZ0eXBhdmlm"}}]}]`, "格式不受支持"},
				{`"image":["https://media.invalid/ref"],"prompt":"@图片2"`, "实际有 1 张"},
			} {
				body := `{"model":"gpt-image-2.6",` + test.input + "}"
				if path == "/api/v1/canvas/image-tasks" {
					body = `{"endpoint":"/images/edits","request":` + body + "}"
				}
				req := httptest.NewRequest("POST", path, strings.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Authorization", "Bearer "+user.Token)
				req.Header.Set("X-Model-Channel-ID", "fixture")
				result := httptest.NewRecorder()
				api.ServeHTTP(result, req)
				if !strings.Contains(result.Body.String(), test.want) || edits.Load() != 0 || balance() != wantBalance {
					t.Fatal(path, test.want, result.Body.String())
				}
			}
		}
		// 在获得连接前注入一次超时，后续请求通过真实 HTTP 传输。
		transport := http.DefaultTransport.(*http.Transport).Clone()
		dial := transport.DialContext
		var attempts atomic.Int32
		transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
			if address == upstream.Listener.Addr().String() && attempts.Add(1) == 1 {
				return nil, context.DeadlineExceeded
			}
			return dial(ctx, network, address)
		}
		previous := http.DefaultTransport
		http.DefaultTransport = transport
		defer func() {
			http.DefaultTransport = previous
			transport.CloseIdleConnections()
		}()
		for _, test := range []struct{ prompt, rejection, failure string }{
			{"缺图 @图片3", "实际有 1 张", ""},
			{"空图 @图片1", "参考图 1 为空", ""},
			{"坏图 @图片1", "图片头无效", ""},
			{"AVIF @图片1", "格式不受支持", ""},
			{"正常 @图片11", "", ""},
			{"截断 @图片1", "", "未接收完整"},
			{"断开 @图片1", "", "EOF"},
			{"过大 @图片1", "", "HTTP 413"},
			{"空响应 @图片1", "", "JSON"},
			{"冷却中 @图片1", "冷却", ""},
			{"坏响应 @图片1", "", "JSON"},
		} {
			before := edits.Load()
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			channelID := "fixture"
			if test.prompt == "坏响应 @图片1" {
				// 独立验证 HTTP 200 完整传输但 JSON 损坏的响应。
				broken := paid.Private.Channels[0]
				broken.ID = rand.Text()
				brokenSettings := paid
				brokenSettings.Private.Channels = []model.ModelChannel{broken}
				if _, err := repository.SaveSettings(brokenSettings, time.Now().Format(time.RFC3339)); err != nil {
					t.Fatal(err)
				}
				channelID = broken.ID
			}
			for key, value := range map[string]string{
				"_canvas_source": "image-workbench", "_canvas_endpoint": "/images/edits", "_canvas_channel_id": channelID,
				"model": "gpt-image-2.6", "prompt": test.prompt, "_canvas_prompt": test.prompt,
			} {
				if err := form.WriteField(key, value); err != nil {
					t.Fatal(err)
				}
			}
			data, count := original.Bytes(), 1
			switch test.prompt {
			case "空图 @图片1":
				data = nil
			case "坏图 @图片1":
				data = original.Bytes()[:16]
			case "AVIF @图片1":
				// 线上被上游拒收的参考图：AVIF 文件头，文件名仍是 .png、类型是 octet-stream。
				data = []byte("\x00\x00\x00\x20ftypavif\x00\x00\x00\x00avifmif1miafMA1B")
			case "正常 @图片11":
				count = 11
			}
			for range count {
				file, err := form.CreateFormFile("image", "reference.png")
				if err != nil {
					t.Fatal(err)
				}
				if _, err := file.Write(data); err != nil {
					t.Fatal(err)
				}
			}
			if err := form.Close(); err != nil {
				t.Fatal(err)
			}
			request, err := http.NewRequest("POST", server.URL+"/api/v1/canvas/image-tasks", &body)
			if err != nil {
				t.Fatal(err)
			}
			request.Header.Set("Content-Type", form.FormDataContentType())
			request.Header.Set("Authorization", "Bearer "+user.Token)
			response, err := server.Client().Do(request)
			if err != nil {
				t.Fatal(err)
			}
			var result struct {
				Code int
				Msg  string
				Data struct {
					ID, Status, ChannelName string
					Error                   struct{ Message string }
				}
			}
			err = json.NewDecoder(response.Body).Decode(&result)
			response.Body.Close()
			if err != nil {
				t.Fatal(err)
			}
			if test.rejection != "" {
				if result.Code == 0 || !strings.Contains(result.Msg, test.rejection) || edits.Load() != before {
					t.Fatal(result)
				}
				t.Log(test.prompt, result.Msg, "upstream=0")
				continue
			}
			if result.Code != 0 || result.Data.ID == "" || result.Data.ChannelName != "E2E" {
				t.Fatal(result)
			}
			until := time.Now().Add(5 * time.Second)
			for result.Data.Status != "completed" && result.Data.Status != "failed" {
				if time.Now().After(until) {
					t.Fatal(result)
				}
				time.Sleep(20 * time.Millisecond)
				call("GET", "/api/v1/canvas/image-tasks/"+result.Data.ID, "", user.Token, &result.Data)
			}
			if edits.Load() != before+1 || (test.failure == "") != (result.Data.Status == "completed") || !strings.Contains(result.Data.Error.Message, test.failure) {
				t.Fatal(test.prompt, result, edits.Load()-before)
			}
			var wantCost float64
			if test.failure == "" {
				wantCost = 2
				wantBalance -= wantCost
			}
			task, found, err := repository.GetUserCanvasImageTask(user.User.ID, result.Data.ID)
			if err != nil || !found || task.Credits != wantCost || balance() != wantBalance {
				t.Fatal("task cost or balance mismatch", test.prompt, task.Credits, balance(), wantBalance, err)
			}
			t.Log(test.prompt, result.Data.Status, result.Data.Error.Message, "upstream=1", "balance", balance())
			if test.failure == "" {
				if attempts.Load() != 2 {
					t.Fatal("dial attempts", attempts.Load())
				}
				stop := start()
				defer stop()
				if _, _, err := service.AdminCanvasImageFile(result.Data.ID, 0); err == nil || !strings.Contains(err.Error(), "等待原图超时") {
					t.Fatal("preview wait", err)
				}
				await(result.Data.ID, "ready", 1, 1)
				stop()
				if slowReads.Load() != 1 {
					t.Fatal("preview refetched original", slowReads.Load())
				}
				check(result.Data.ID, "image", 640, 400)
				t.Log("2 dials, 1 POST, preview timed out, 1 slow download archived and read back")
			}
		}
	})
	t.Run("direct edit disconnect", func(t *testing.T) {
		if _, err := repository.SaveSettings(paid, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
		before := balance()
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		body := `{"model":"gpt-image-2.6","prompt":"cancel-edit","images":[{"url":"https://media.invalid/ref"}]}`
		req, err := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/v1/images/edits", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+user.Token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Model-Channel-ID", "fixture")
		go func() {
			if res, err := server.Client().Do(req); err == nil {
				res.Body.Close()
			}
		}()
		select {
		case <-editStarted:
			if balance() != before-2 {
				t.Fatal("expected two credits reserved", before, balance())
			}
		case <-time.After(2 * time.Second):
			t.Fatal("edit did not reach upstream")
		}
		started := time.Now()
		cancel()
		select {
		case <-editCancelled:
			t.Log("upstream cancellation latency", time.Since(started))
		case <-time.After(2 * time.Second):
			t.Fatal("edit continued after disconnect")
		}
		for balance() != before && time.Since(started) < 2*time.Second {
			time.Sleep(10 * time.Millisecond)
		}
		if balance() != before {
			t.Fatal("incorrect refund", before, balance())
		}
		t.Log("credits", before, before-2, balance())
		if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("direct edit partial body disconnect", func(t *testing.T) {
		if _, err := repository.SaveSettings(paid, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
		before := balance()
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		body := `{"model":"gpt-image-2.6","prompt":"partial-edit","images":[{"url":"https://media.invalid/ref"}]}`
		req, err := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/v1/images/edits", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+user.Token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Model-Channel-ID", "fixture")
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-partialStarted:
			if balance() != before-2 {
				t.Fatal("expected two credits reserved before partial body", before, balance())
			}
		case <-time.After(2 * time.Second):
			t.Fatal("partial body did not start")
		}
		started := time.Now()
		cancel()
		res.Body.Close()
		select {
		case <-partialCancelled:
		case <-time.After(2 * time.Second):
			t.Fatal("upstream partial body did not observe cancellation")
		}
		for balance() != before && time.Since(started) < 2*time.Second {
			time.Sleep(10 * time.Millisecond)
		}
		if balance() != before {
			t.Fatal("partial body disconnect not refunded", before, balance())
		}
		if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("image channel failover", func(t *testing.T) {
		var primary, backup atomic.Int32
		bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch n := primary.Add(1); {
			case n <= 3:
				w.WriteHeader(http.StatusRequestEntityTooLarge)
			case n == 5:
				// 线上 Grsai 的负载故障是 HTTP 400，必须和 503 一样计入渠道故障。
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				fmt.Fprint(w, `{"error":{"message":"excessive system load"}}`)
			case n == 6:
				// 线上更多的余额、负载故障是 HTTP 200 包着错误体，同样计入渠道故障。
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprint(w, `{"code":1,"msg":"insufficient credits"}`)
			default:
				w.WriteHeader(http.StatusServiceUnavailable)
			}
		}))
		defer bad.Close()
		good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			backup.Add(1)
			fmt.Fprintf(w, `{"data":[{"url":"%s/stored.png"}]}`, upstream.URL)
		}))
		defer good.Close()
		primaryID := rand.Text()
		routes := settings
		channel := model.ModelChannel{ID: primaryID, Name: "primary", Enabled: true, Models: []string{"gpt-image-2.6"}, BaseURL: bad.URL, APIKey: rand.Text()}
		routes.Private.Channels = []model.ModelChannel{channel}
		channel.ID, channel.Name, channel.Protocol = rand.Text(), "incompatible", "kie"
		routes.Private.Channels = append(routes.Private.Channels, channel)
		channel.ID, channel.Name, channel.Protocol, channel.BaseURL = rand.Text(), "backup", "openai", good.URL
		channel.Billing = &model.ModelChannelBilling{Unit: "image", UnitPriceCNY: 0.25}
		routes.Private.Channels = append(routes.Private.Channels, channel)
		save := func(value model.Settings) {
			if _, err := repository.SaveSettings(value, time.Now().Format(time.RFC3339)); err != nil {
				t.Fatal(err)
			}
		}
		save(routes)
		defer save(settings)
		body := fmt.Sprintf(`{"source":"image-workbench","channelId":%q,"request":{"model":"gpt-image-2.6","prompt":"渠道验证"}}`, primaryID)
		for i := 1; i <= 7; i++ {
			var result struct {
				ID, Status, ChannelID, ChannelName, ProgressNote string
				Detail                                           string `json:"error_detail"`
			}
			call("POST", "/api/v1/canvas/image-tasks", body, user.Token, &result)
			deadline := time.Now().Add(5 * time.Second)
			for result.Status != "failed" && result.Status != "completed" {
				if time.Now().After(deadline) {
					t.Fatal(result)
				}
				time.Sleep(20 * time.Millisecond)
				call("GET", "/api/v1/canvas/image-tasks/"+result.ID, "", user.Token, &result)
			}
			task, found, err := repository.GetUserCanvasImageTask(user.User.ID, result.ID)
			if err != nil || !found || task.ChannelID != result.ChannelID || task.ChannelName != result.ChannelName {
				t.Fatal("route mismatch", result, err)
			}
			if i <= 3 {
				// 413 属于请求输入问题，不触发自动切换。
				if result.Status != "failed" || result.ChannelID != primaryID || task.Credits != 0 || !strings.Contains(result.Detail, "HTTP 413") {
					t.Fatal(i, result, task.Credits)
				}
			} else if result.Status != "completed" || result.ChannelID != channel.ID || task.AmountCNY != 0.25 || result.ProgressNote != "" {
				// i=4..6 在任务内从 primary 切到 backup 成功；primary 因此被计入 3 次故障暂停，i=7 创建时即路由到 backup。
				t.Fatal(i, result, task.AmountCNY, result.ProgressNote)
			}
		}
		if primary.Load() != 6 || backup.Load() != 4 {
			t.Fatal("unexpected upstream counts", primary.Load(), backup.Load())
		}
		t.Log("3x413 ignored; 503+400(load)+200(credits) each failed over inside the same task to backup; next task routed to backup by cooling; cost 0.25")
		routes.Private.Channels = routes.Private.Channels[:2]
		save(routes)
		request := httptest.NewRequest("POST", "/api/v1/canvas/image-tasks", strings.NewReader(body))
		request.Header.Set("Authorization", "Bearer "+user.Token)
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		started := time.Now()
		api.ServeHTTP(recorder, request)
		var rejection struct {
			Code int
			Msg  string
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &rejection); err != nil || rejection.Code == 0 || !strings.Contains(rejection.Msg, "冷却") || primary.Load() != 6 || backup.Load() != 4 {
			t.Fatal("expected fast refusal without compatible route", err, rejection)
		}
		t.Logf("all compatible routes cooling down: zero upstream calls, returned in %v", time.Since(started))
		official := model.ModelChannel{ID: rand.Text(), Protocol: "minimax", Enabled: true, Models: []string{"MiniMax-H3-Image"}, BaseURL: "https://api.minimax.cn", APIKey: rand.Text()}
		metaso := official
		metaso.ID, metaso.BaseURL = rand.Text(), "https://metaso.cn/api/minimax"
		other := official
		other.ID, other.BaseURL = rand.Text(), "https://api.minimax.io"
		routes.Private.Channels = []model.ModelChannel{official, metaso, other}
		save(routes)
		for range 3 {
			_, attempt, err := service.RouteImageChannel(official, official.Models[0])
			if err != nil {
				t.Fatal(err)
			}
			attempt.Finish(false, true)
		}
		selected, attempt, err := service.RouteImageChannel(official, official.Models[0])
		if err != nil || selected.ID != other.ID {
			t.Fatal("MiniMax request routed to incompatible endpoint", selected.ID, err)
		}
		attempt.Finish(true, false)
		t.Log("MiniMax official skipped Metaso and selected compatible official channel")
	})
	t.Run("async image rejection stays on primary", func(t *testing.T) {
		var submitted, polled, backupCalls atomic.Int32
		primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch {
			case r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/images/generations"):
				submitted.Add(1)
				fmt.Fprint(w, `{"code":200,"data":[{"task_id":"review","status":"pending"}]}`)
			case r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/tasks/review"):
				polled.Add(1)
				fmt.Fprint(w, `{"code":200,"data":{"status":"failed","error":{"message":"content policy violation"}}}`)
			default:
				http.NotFound(w, r)
			}
		}))
		defer primary.Close()
		backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			backupCalls.Add(1)
			http.Error(w, "unexpected retry", http.StatusBadRequest)
		}))
		defer backup.Close()
		primaryID := rand.Text()
		routes := settings
		routes.Private.Channels = []model.ModelChannel{
			{ID: primaryID, Name: "异步主渠道", Enabled: true, Protocol: "apimart", Models: []string{"gpt-image-2.6"}, BaseURL: primary.URL, APIKey: rand.Text()},
			{ID: rand.Text(), Name: "异步备用渠道", Enabled: true, Protocol: "apimart", Models: []string{"gpt-image-2.6"}, BaseURL: backup.URL, APIKey: rand.Text()},
		}
		save := func(value model.Settings) {
			if _, err := repository.SaveSettings(value, time.Now().Format(time.RFC3339)); err != nil {
				t.Fatal(err)
			}
		}
		save(routes)
		defer save(settings)
		var result struct {
			ID, Status, ChannelID, ProgressNote string
			Error                               struct{ Message string }
		}
		body := fmt.Sprintf(`{"source":"image-workbench","channelId":%q,"request":{"model":"gpt-image-2.6","prompt":"异步审核拒图"}}`, primaryID)
		call("POST", "/api/v1/canvas/image-tasks", body, user.Token, &result)
		taskID := result.ID
		deadline := time.Now().Add(5 * time.Second)
		for result.Status != "failed" && result.Status != "completed" {
			if time.Now().After(deadline) || result.ProgressNote != "" {
				t.Fatal(result)
			}
			time.Sleep(20 * time.Millisecond)
			call("GET", "/api/v1/canvas/image-tasks/"+taskID, "", user.Token, &result)
		}
		if result.ID != taskID || result.Status != "failed" || result.ChannelID != primaryID || result.ProgressNote != "" || result.Error.Message != "content policy violation" {
			t.Fatal("unexpected rejection result", result)
		}
		if submitted.Load() != 1 || polled.Load() != 1 || backupCalls.Load() != 0 {
			t.Fatal("unexpected request counts", submitted.Load(), polled.Load(), backupCalls.Load())
		}
	})
	t.Run("in-task image failover loading note", func(t *testing.T) {
		gate := make(chan struct{})
		var releaseOnce sync.Once
		release := func() { releaseOnce.Do(func() { close(gate) }) }
		var flakyCalls, backupCalls atomic.Int32
		flaky := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			flakyCalls.Add(1)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprint(w, `{"error":{"message":"too many requests"}}`)
		}))
		defer flaky.Close()
		good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			backupCalls.Add(1)
			<-gate
			fmt.Fprintf(w, `{"data":[{"url":"%s/stored.png"}]}`, upstream.URL)
		}))
		defer good.Close()
		defer release()
		flakyID, goodID := rand.Text(), rand.Text()
		routes := settings
		routes.Private.Channels = []model.ModelChannel{
			{ID: flakyID, Name: "测试主渠道", Enabled: true, Protocol: "openai", Models: []string{"gpt-image-2.6"}, BaseURL: flaky.URL, APIKey: rand.Text()},
			{ID: goodID, Name: "测试备用渠道", Enabled: true, Protocol: "openai", Models: []string{"gpt-image-2.6"}, BaseURL: good.URL, APIKey: rand.Text(), Billing: &model.ModelChannelBilling{Unit: "image", UnitPriceCNY: 0.5}},
		}
		save := func(value model.Settings) {
			if _, err := repository.SaveSettings(value, time.Now().Format(time.RFC3339)); err != nil {
				t.Fatal(err)
			}
		}
		save(routes)
		defer save(settings)

		var result struct {
			ID, Status, ChannelID, ChannelName, ProgressNote string
		}
		body := fmt.Sprintf(`{"source":"image-workbench","channelId":%q,"request":{"model":"gpt-image-2.6","prompt":"切换提示验证"}}`, flakyID)
		call("POST", "/api/v1/canvas/image-tasks", body, user.Token, &result)
		taskID := result.ID
		deadline := time.Now().Add(5 * time.Second)
		for result.ChannelID != goodID || result.ProgressNote == "" {
			if time.Now().After(deadline) || result.Status == "failed" {
				t.Fatal("expected in-task switch with loading note", result)
			}
			time.Sleep(20 * time.Millisecond)
			call("GET", "/api/v1/canvas/image-tasks/"+taskID, "", user.Token, &result)
		}
		if result.ID != taskID || !strings.Contains(result.ProgressNote, "测试主渠道") || !strings.Contains(result.ProgressNote, "测试备用渠道") || !strings.Contains(result.ProgressNote, "耗时可能稍长") {
			t.Fatal("unexpected task id or note", taskID, result)
		}
		var batch []struct {
			ID, ProgressNote, ChannelID string
		}
		call("POST", "/api/v1/canvas/image-tasks/status", fmt.Sprintf(`{"ids":[%q]}`, taskID), user.Token, &batch)
		if len(batch) != 1 || batch[0].ID != taskID || batch[0].ChannelID != goodID || batch[0].ProgressNote != result.ProgressNote {
			t.Fatal("batch status missing loading note", batch, result.ProgressNote)
		}
		release()
		deadline = time.Now().Add(5 * time.Second)
		for result.Status != "completed" && result.Status != "failed" {
			if time.Now().After(deadline) {
				t.Fatal("task did not finish after failover", result)
			}
			time.Sleep(20 * time.Millisecond)
			call("GET", "/api/v1/canvas/image-tasks/"+taskID, "", user.Token, &result)
		}
		task, found, err := repository.GetUserCanvasImageTask(user.User.ID, taskID)
		if err != nil || !found || result.Status != "completed" || result.ProgressNote != "" || task.ProgressNote != "" || task.ChannelID != goodID || task.AmountCNY != 0.5 || flakyCalls.Load() != 1 || backupCalls.Load() != 1 {
			t.Fatal("final failover result mismatch", result, task.AmountCNY, task.ProgressNote, err)
		}
		t.Log("same task switched after 429, single and batch polling exposed loading note, completed on backup and cleared note")

		// client.Do 超时在 recorder 里表现为 HTTP 502 包装错误（transferErr 为空），也必须识别为传输失败而不切换。
		slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			time.Sleep(2 * time.Second)
			fmt.Fprintf(w, `{"data":[{"url":"%s/stored.png"}]}`, upstream.URL)
		}))
		defer slow.Close()
		slowID := rand.Text()
		routes.Private.Channels = []model.ModelChannel{
			{ID: slowID, Name: "超时主渠道", Enabled: true, Protocol: "openai", Models: []string{"gpt-image-2.6"}, BaseURL: slow.URL, APIKey: rand.Text(), Timeout: 1},
			{ID: goodID, Name: "测试备用渠道", Enabled: true, Protocol: "openai", Models: []string{"gpt-image-2.6"}, BaseURL: good.URL, APIKey: rand.Text()},
		}
		save(routes)
		timeoutBody := fmt.Sprintf(`{"source":"image-workbench","channelId":%q,"request":{"model":"gpt-image-2.6","prompt":"超时禁止切换验证"}}`, slowID)
		result.ID, result.Status, result.ChannelID, result.ProgressNote = "", "", "", ""
		call("POST", "/api/v1/canvas/image-tasks", timeoutBody, user.Token, &result)
		taskID = result.ID
		deadline = time.Now().Add(8 * time.Second)
		for result.Status != "failed" && result.Status != "completed" {
			if time.Now().After(deadline) {
				t.Fatal("timeout task did not finish", result)
			}
			time.Sleep(20 * time.Millisecond)
			call("GET", "/api/v1/canvas/image-tasks/"+taskID, "", user.Token, &result)
		}
		if result.Status != "failed" || result.ChannelID != slowID || backupCalls.Load() != 1 {
			t.Fatal("transport timeout must not switch channels", result, backupCalls.Load())
		}
		t.Log("upstream client.Do timeout kept task on primary and made zero backup calls")
	})
	backup := settings.Private.Channels[0]
	backup.ID, backup.Name = "fixture-backup", "E2E 备用"
	settings.Private.Channels = append(settings.Private.Channels, backup)
	if _, err := repository.SaveSettings(settings, time.Now().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	t.Run("protected edit", func(t *testing.T) {
		base := image.NewNRGBA(image.Rect(0, 0, 8, 8))
		var raw, mask bytes.Buffer
		if err := png.Encode(&raw, base); err != nil {
			t.Fatal(err)
		}
		base.Pix[3] = 255
		if err := png.Encode(&mask, base); err != nil {
			t.Fatal(err)
		}
		body := fmt.Sprintf(`{"source":"canvas","feature":"局部编辑","endpoint":"/images/edits","channelId":"fixture","prompt":"mask-test","localEdit":{"original":%q,"mask":%q},"request":{"model":"gpt-image-2.6","prompt":"mask-test"}}`, base64.StdEncoding.EncodeToString(raw.Bytes()), base64.StdEncoding.EncodeToString(mask.Bytes()))
		var result served
		call("POST", "/api/v1/canvas/image-tasks", body, user.Token, &result)
		deadline := time.Now().Add(5 * time.Second)
		for result.ImageURL == "" && time.Now().Before(deadline) {
			time.Sleep(20 * time.Millisecond)
			call("GET", "/api/v1/canvas/image-tasks/"+result.ID, "", user.Token, &result)
		}
		payload, ok := strings.CutPrefix(result.ImageURL, "data:image/png;base64,")
		if !ok {
			t.Fatal("missing protected result")
		}
		data, err := base64.StdEncoding.DecodeString(payload)
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil || img.Bounds() != base.Bounds() {
			t.Fatal("wrong edit dimensions", err)
		}
		for i := range 64 {
			if _, _, _, alpha := img.At(i%8, i/8).RGBA(); (alpha != 0) != (i == 0) {
				t.Fatal("mask mismatch at pixel", i)
			}
		}
		if job := runAttempt(result.ID, "ready", 1); job.ObjectID == "" {
			t.Fatal("missing protected archive")
		}
		archived, _, err := service.AdminCanvasImageFile(result.ID, 0)
		if err != nil || !bytes.Equal(archived, data) {
			t.Fatal("archived bytes differ from displayed result", err)
		}
	})
	t.Run("native mask 400 fallback", func(t *testing.T) {
		redImg := image.NewRGBA(image.Rect(0, 0, 8, 8))
		for i := range 64 {
			redImg.Pix[i*4], redImg.Pix[i*4+1], redImg.Pix[i*4+2], redImg.Pix[i*4+3] = 210, 30, 40, 255
		}
		selImg := image.NewRGBA(image.Rect(0, 0, 8, 8))
		for y := 2; y <= 5; y++ {
			for x := 2; x <= 5; x++ {
				idx := (y*8 + x) * 4
				selImg.Pix[idx], selImg.Pix[idx+3] = 0, 255
			}
		}
		encode := func(m image.Image) []byte {
			var buf bytes.Buffer
			if err := png.Encode(&buf, m); err != nil {
				t.Fatal(err)
			}
			return buf.Bytes()
		}
		origPNG := encode(redImg)
		selPNG := encode(selImg)
		nativeAlphaPNG := encode(nativeBlue)
		markedPNG := encode(photo)
		markedPrompt := "参考图中蓝色高亮覆盖区域 native-fallback-e2e 改人物"
		body := &bytes.Buffer{}
		form := multipart.NewWriter(body)
		for key, value := range map[string]string{
			"_canvas_source": "canvas", "_canvas_endpoint": "/images/edits", "_canvas_channel_id": "fixture",
			"model": "gpt-image-2.6", "prompt": "仅修改遮罩指定区域 native-fallback-e2e 改人物", "_canvas_prompt": markedPrompt,
			"_canvas_native_mask": "1", "_canvas_marked_prompt": markedPrompt,
		} {
			_ = form.WriteField(key, value)
		}
		for field, content := range map[string][]byte{
			"image": origPNG, "mask": nativeAlphaPNG,
			"_canvas_original": origPNG, "_canvas_mask": selPNG, "_canvas_marked_fallback": markedPNG,
		} {
			part, err := form.CreateFormFile(field, field+".png")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = part.Write(content)
		}
		_ = form.Close()

		before := nativeCalls.Load()
		req, err := http.NewRequest("POST", server.URL+"/api/v1/canvas/image-tasks", body)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", form.FormDataContentType())
		req.Header.Set("Authorization", "Bearer "+user.Token)
		resp, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var created struct {
			Code int
			Msg  string
			Data struct {
				ID string
			}
		}
		if err := json.NewDecoder(resp.Body).Decode(&created); err != nil || created.Data.ID == "" {
			resp.Body.Close()
			t.Fatalf("create failed: code=%d msg=%s err=%v", created.Code, created.Msg, err)
		}
		resp.Body.Close()

		var imageURL, status, errText string
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			time.Sleep(30 * time.Millisecond)
			req, _ = http.NewRequest("GET", server.URL+"/api/v1/canvas/image-tasks/"+created.Data.ID, nil)
			req.Header.Set("Authorization", "Bearer "+user.Token)
			resp, err = server.Client().Do(req)
			if err != nil {
				t.Fatal(err)
			}
			var polled struct {
				Data struct {
					ImageURL string `json:"image_url"`
					Status   string `json:"status"`
					Error    string `json:"error"`
				}
			}
			_ = json.NewDecoder(resp.Body).Decode(&polled)
			resp.Body.Close()
			imageURL, status, errText = polled.Data.ImageURL, polled.Data.Status, polled.Data.Error
			if status == "completed" || status == "failed" {
				break
			}
		}
		if status != "completed" || imageURL == "" {
			t.Fatalf("fallback task did not complete: status=%s err=%s", status, errText)
		}
		if got := nativeCalls.Load() - before; got != 2 {
			t.Fatalf("expected exactly 2 upstream attempts, got %d", got)
		}
		if !nativeFirstHasMask.Load() || nativeSecondHasMask.Load() {
			t.Fatalf("unexpected mask presence: first=%v second=%v", nativeFirstHasMask.Load(), nativeSecondHasMask.Load())
		}
		if nativeSecondPrompt.Load() != markedPrompt {
			t.Fatalf("fallback prompt mismatch: %v", nativeSecondPrompt.Load())
		}
		if got, _ := nativeSecondImg.Load().([]byte); !bytes.Equal(got, markedPNG) {
			t.Fatal("fallback image is not the blue-marked fallback bytes")
		}
		payload, ok := strings.CutPrefix(imageURL, "data:image/png;base64,")
		if !ok {
			t.Fatal("expected PNG data URL from local edit composite")
		}
		decoded, err := base64.StdEncoding.DecodeString(payload)
		if err != nil {
			t.Fatal(err)
		}
		out, err := png.Decode(bytes.NewReader(decoded))
		if err != nil {
			t.Fatal(err)
		}
		changedInside := false
		for y := 0; y < 8; y++ {
			for x := 0; x < 8; x++ {
				r, g, b, _ := out.At(x, y).RGBA()
				r8, g8, b8 := uint8(r>>8), uint8(g>>8), uint8(b>>8)
				if x >= 2 && x <= 5 && y >= 2 && y <= 5 {
					if r8 != 210 || g8 != 30 || b8 != 40 {
						changedInside = true
					}
				} else if r8 != 210 || g8 != 30 || b8 != 40 {
					t.Fatalf("pixel outside mask changed at (%d,%d): got (%d,%d,%d)", x, y, r8, g8, b8)
				}
			}
		}
		if !changedInside {
			t.Fatal("upstream generated pixels were not composited inside selection")
		}
	})
	t.Run("upload rejection messages", func(t *testing.T) {
		before := writes.Load()
		for _, test := range []struct {
			data []byte
			want string
		}{
			{nil, "上传内容为空"},
			{[]byte("broken"), "图片内容无效或已损坏"},
			{original.Bytes()[:16], "图片内容无效或已损坏"},
			{original.Bytes(), "ok"},
		} {
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			part, err := form.CreateFormFile("file", "image.png")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := part.Write(test.data); err != nil {
				t.Fatal(err)
			}
			if err := form.Close(); err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest("POST", "/api/v1/files", &body)
			req.Header.Set("Authorization", "Bearer "+user.Token)
			req.Header.Set("Content-Type", form.FormDataContentType())
			response := httptest.NewRecorder()
			api.ServeHTTP(response, req)
			var result struct {
				Code int
				Msg  string
				Data service.UploadedStorageObject
			}
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil || result.Msg != test.want {
				t.Fatal("wrong upload response", result.Msg, err)
			}
			if test.want != "ok" {
				if result.Code != 1 || writes.Load() != before {
					t.Fatal("invalid image persisted")
				}
			} else if result.Code != 0 || result.Data.ID == "" || result.Data.Bytes != int64(len(test.data)) {
				t.Fatal("valid upload missing")
			}
		}
	})
	if os.Getenv("IMAGE_ARCHIVE_BROWSER_PASSWORD") != "" {
		frontend, err := url.Parse("http://127.0.0.1:2325")
		if err != nil {
			t.Fatal(err)
		}
		mux := http.NewServeMux()
		mux.Handle("/api/", api)
		mux.Handle("/", httputil.NewSingleHostReverseProxy(frontend))
		done := make(chan struct{}, 1)
		mux.HandleFunc("POST /test/finish", func(writer http.ResponseWriter, request *http.Request) { done <- struct{}{} })
		mux.HandleFunc("POST /test/expire", func(writer http.ResponseWriter, request *http.Request) {
			expired.Store(true)
			fmt.Fprintf(writer, "generations=%d downloads=%d", generations.Load(), downloads.Load())
		})
		browser := httptest.NewServer(mux)
		defer browser.Close()
		reviewer := httptest.NewServer(mux)
		defer reviewer.Close()
		t.Log("browser fixture", browser.URL, reviewer.URL)
		select {
		case <-done:
		case <-time.After(15 * time.Minute):
			t.Fatal("browser verification timed out")
		}
	}
}
