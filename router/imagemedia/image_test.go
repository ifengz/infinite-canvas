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
	var downloads, generations atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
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
		case "/stored.png":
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
		until := time.Now().Add(10 * time.Second)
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
	runAttempt(limit, "failed", 5)
	if _, err := os.Stat(files[0]); !os.IsNotExist(err) {
		t.Fatal("expired staging file retained", err)
	}
	unavailable.Store(false)
	t.Log("worker and preview shared one download; expired staged copy removed after final attempt")
	recovered := newResult(upstream.URL + "/result.png")
	payload := fmt.Sprintf(`{"images":[{"storageKey":"server:%s"}]}`, objectID)
	if err := database.Create(&model.ImageGenerationLog{ID: rand.Text(), UserID: user.User.ID, TaskID: recovered, PayloadJSON: payload}).Error; err != nil {
		t.Fatal(err)
	}
	if job := runAttempt(recovered, "ready", 1); job.ObjectID != shared.ID {
		t.Fatal("saved workbench result not recovered", job)
	}
	webp := "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="
	valid := newResult(webp)
	runAttempt(valid, "ready", 1)
	check(valid, "image?position=0", 1, 1)
	truncated := newResult("data:image/webp;base64," + base64.StdEncoding.EncodeToString([]byte("RIFF\x00\x00\x00\x00WEBPVP")))
	if job := runAttempt(truncated, "pending", 1); job.ObjectID != "" || job.Error == "" {
		t.Fatal("truncated WebP accepted", job)
	}
	t.Log("expired source recovered from owned result; valid WebP decoded and truncated WebP rejected")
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
