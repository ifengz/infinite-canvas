package integration

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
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
	"gorm.io/gorm"
)

func TestInspiration(t *testing.T) {
	gin.SetMode(gin.TestMode)
	gin.DefaultWriter = io.Discard
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(t.TempDir(), "test.db"), AILogDir: t.TempDir(), JWTSecret: rand.Text()}
	dav := &webdav.Handler{FileSystem: webdav.NewMemFS(), LockSystem: webdav.NewMemLS()}
	var locked atomic.Bool
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "MKCOL" && locked.Swap(false) {
			w.WriteHeader(http.StatusLocked)
			return
		}
		dav.ServeHTTP(w, r)
	}))
	defer web.Close()
	settings := model.Settings{}
	allowRegister := true
	settings.Public.Auth.AllowRegister = &allowRegister
	mode := os.Getenv("INSPIRATION_BROWSER_TEST")
	settings.Private.Storage = model.PrivateStorageSetting{AllowUserGlobalProvider: true, AutoSyncAllAssets: mode != "local", Providers: []model.StorageProvider{{
		Type: model.StorageProviderTypeWebDAV, Enabled: true, Endpoint: web.URL, AllowPrivateNetwork: true, Username: rand.Text(), Password: rand.Text(),
	}}}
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
	defer connection.Close()
	api := router.New()
	if mode == "webdav" || mode == "local" {
		port := 2325
		if value := os.Getenv("INSPIRATION_FRONTEND_PORT"); value != "" {
			port, err = strconv.Atoi(value)
			if err != nil || port < 1 || port > 65535 {
				t.Fatal("invalid dev frontend port")
			}
		}
		frontend, err := url.Parse("http://127.0.0.1:" + strconv.Itoa(port))
		if err != nil {
			t.Fatal(err)
		}
		mux := http.NewServeMux()
		mux.Handle("/api/", api)
		mux.Handle("/", httputil.NewSingleHostReverseProxy(frontend))
		server := httptest.NewServer(mux)
		t.Log("browser fixture", server.URL)
		defer server.Close()
		defer server.CloseClientConnections()
		<-time.After(2 * time.Hour)
		return
	}
	owner, err := service.Register("collector", rand.Text())
	if err != nil {
		t.Fatal(err)
	}
	other, err := service.Register("colleague", rand.Text())
	if err != nil {
		t.Fatal(err)
	}
	request := func(token, method, path, contentType string, body io.Reader) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/v1/inspirations"+path, body)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", contentType)
		res := httptest.NewRecorder()
		api.ServeHTTP(res, req)
		return res
	}
	if request("", "GET", "", "", nil).Code != http.StatusUnauthorized {
		t.Fatal("unauthenticated list")
	}
	var original bytes.Buffer
	if err := png.Encode(&original, image.NewRGBA(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	upload := func(expected bool) {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		if err := form.WriteField("sourceUrl", "https://example.org/pin?secret=omit#fragment"); err != nil {
			t.Fatal(err)
		}
		part, err := form.CreateFormFile("file", "test.png")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(original.Bytes()); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		res := request(owner.Token, "POST", "", form.FormDataContentType(), &body)
		var result struct {
			Code int
			Data *bool
		}
		if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil || result.Code != 0 || result.Data == nil || *result.Data != expected {
			t.Fatal("upload/dedup failed", res.Code)
		}
	}
	locked.Store(true)
	upload(true)
	if locked.Load() {
		t.Fatal("expected WebDAV lock contention")
	}
	upload(false)
	list := func(token, scope string, count int) []model.Inspiration {
		t.Helper()
		res := request(token, "GET", "?type="+scope, "", nil)
		var result struct {
			Code int
			Data *model.InspirationPage
		}
		if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil || result.Code != 0 || result.Data == nil || len(result.Data.Items) != count || result.Data.Total != int64(count) {
			t.Fatal("unexpected list", scope, count)
		}
		return result.Data.Items
	}
	item := list(owner.Token, "mine", 1)[0]
	if item.Shared || item.SourceURL != "https://example.org/pin" {
		t.Fatal("unsafe defaults")
	}
	list(other.Token, "mine", 0)
	list(other.Token, "team", 0)
	read := func(token string, allowed bool) {
		t.Helper()
		res := request(token, "GET", "/"+item.ID+"/content", "", nil)
		if bytes.Equal(original.Bytes(), res.Body.Bytes()) != allowed || res.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("unexpected image access", allowed)
		}
	}
	change := func(token, action string, allowed bool) {
		t.Helper()
		res := request(token, "POST", "/"+item.ID, "application/json", strings.NewReader(`{"action":"`+action+`"}`))
		var result struct{ Code int }
		if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil || (result.Code == 0) != allowed {
			t.Fatal("unexpected change", action, allowed)
		}
	}
	read(owner.Token, true)
	read(other.Token, false)
	change(other.Token, "copy", false)
	change(other.Token, "share", false)
	change(owner.Token, "share", true)
	list(other.Token, "team", 1)
	read(other.Token, true)
	var copied struct {
		Code int
		Data string
	}
	res := request(other.Token, "POST", "/"+item.ID, "application/json", strings.NewReader(`{"action":"copy"}`))
	if err := json.Unmarshal(res.Body.Bytes(), &copied); err != nil || copied.Code != 0 || copied.Data == "" {
		t.Fatal("copy failed")
	}
	list(other.Token, "mine", 0)
	list(owner.Token, "team", 1)
	change(other.Token, "delete", false)
	change(other.Token, "unshare", false)
	change(owner.Token, "unshare", true)
	read(other.Token, false)
	list(other.Token, "team", 0)
	change(other.Token, "copy", false)
	failDelete := true
	if err := database.Callback().Delete().Before("gorm:delete").Register("test:fail_delete", func(tx *gorm.DB) {
		if failDelete {
			tx.AddError(errors.New("simulated delete failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	change(owner.Token, "delete", false)
	failDelete = false
	list(owner.Token, "mine", 0)
	read(owner.Token, false)
	change(owner.Token, "share", false)
	upload(true)
	item = list(owner.Token, "mine", 1)[0]
	read(owner.Token, true)
	change(owner.Token, "delete", true)
	item.ID = copied.Data
	read(other.Token, true)
	read(owner.Token, false)
	change(other.Token, "share", false)
	change(owner.Token, "delete", false)
	if request("", "GET", "/"+item.ID+"/content", "", nil).Code != http.StatusUnauthorized {
		t.Fatal("anonymous copy access")
	}
	for _, suffix := range []string{"", "/content"} {
		public := httptest.NewRecorder()
		api.ServeHTTP(public, httptest.NewRequest("GET", "/api/files/"+item.ID+suffix, nil))
		if bytes.Equal(original.Bytes(), public.Body.Bytes()) || strings.Contains(public.Body.String(), item.ID) {
			t.Fatal("private copy exposed via public files")
		}
	}
	change(other.Token, "delete", true)
	read(other.Token, false)
	var count int64
	if err := database.Model(&model.Inspiration{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("leftover inspiration records", count)
	}
}
