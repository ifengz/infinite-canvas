package imagemedia

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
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
)

func TestImageArchive(t *testing.T) {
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
	var downloads, generations atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/v1/images/generations":
			generations.Add(1)
			writer.Header().Set("Content-Type", "application/json")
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
	call("POST", "/api/v1/canvas/image-tasks", `{"source":"image","channelId":"fixture","prompt":"颜色校验图","request":{"model":"gpt-image-2.6","prompt":"颜色校验图"}}`, user.Token, &task)
	deadline := time.Now().Add(10 * time.Second)
	for task.Status != "completed" {
		if time.Now().After(deadline) || task.Status == "failed" {
			t.Fatalf("generation status: %s", task.Status)
		}
		time.Sleep(20 * time.Millisecond)
		call("GET", "/api/v1/canvas/image-tasks/"+task.ID, "", user.Token, &task)
	}
	expired.Store(true)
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
		if list.Total != 1 || len(list.Items) != 1 || list.Items[0].ID != task.ID || list.Items[0].UserID != user.User.ID || !list.Items[0].HasImage || strings.HasPrefix(list.Items[0].ImageURL, "data:") {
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
		expired.Store(false)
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
