package router

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/service"
)

func TestAdminUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:", AILogDir: t.TempDir(), JWTSecret: rand.Text(), AdminUsername: "reviewer", AdminPassword: rand.Text()}
	db, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	conn.SetMaxOpenConns(1)
	defer conn.Close()
	if err := service.EnsureDefaultAdmin(); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(New())
	defer server.Close()
	request := func(method, path, body, token string, data any) {
		t.Helper()
		req, err := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var result struct {
			Code int
			Data json.RawMessage
			Msg  string
		}
		if err := json.NewDecoder(res.Body).Decode(&result); err != nil || res.StatusCode != 200 || result.Code != 0 {
			t.Fatalf("%s: HTTP %d code %d %s: %v", path, res.StatusCode, result.Code, result.Msg, err)
		}
		if data != nil {
			if err := json.Unmarshal(result.Data, data); err != nil {
				t.Fatal(err)
			}
		}
	}
	var admin model.AuthSession
	request("POST", "/api/auth/login", fmt.Sprintf(`{"username":"reviewer","password":%q}`, config.Cfg.AdminPassword), "", &admin)
	user, err := service.SaveUser(model.User{Username: "operator", Role: model.UserRoleUser, Status: model.UserStatusActive}, rand.Text())
	if err != nil {
		t.Fatal(err)
	}
	day := time.Now().Format(time.DateOnly)
	stamp := day + "T09:00:00+08:00"
	images := make([]model.CanvasImageTask, 2001)
	for index := range images {
		images[index] = model.CanvasImageTask{ID: fmt.Sprintf("img-%04d", index), UserID: admin.User.ID, UserDisplayName: "reviewer", Model: "fixture-image", Status: "completed", AmountCNY: 0.01, CostSource: "price", CreatedAt: stamp}
	}
	images[0].ImageURL = "data:image/png;base64," + strings.Repeat("A", 1024*1024)
	if err := db.CreateInBatches(images, 50).Error; err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-24 * time.Hour).UTC().Format(time.RFC3339)
	video := model.VideoTask{ID: "video-1", UpstreamTaskID: "remote-1", UserID: admin.User.ID, UserDisplayName: "reviewer", Model: "fixture-video", Status: "completed", AmountCNY: 1.5, UpstreamPoints: 150, CostSource: "actual", CreatedAt: stamp, CompletedAt: old}
	if err := db.Create(&video).Error; err != nil {
		t.Fatal(err)
	}
	if err := service.DeleteUserCanvasImageTask(user.ID, images[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, found, err := service.GetUserCanvasImageTask(admin.User.ID, images[0].ID); err != nil || !found {
		t.Fatal("another user's delete hid the record", err)
	}
	request("DELETE", "/api/v1/canvas/image-tasks/img-0000", "", admin.Token, nil)
	request("DELETE", "/api/v1/video-tasks/remote-1", "", admin.Token, nil)
	if _, found, err := service.GetUserCanvasImageTask(admin.User.ID, images[0].ID); err != nil || found {
		t.Error("image still visible", err)
	}
	if _, found, err := service.GetUserVideoTask(admin.User.ID, video.ID); err != nil || found {
		t.Error("video still visible", err)
	}
	var videoList model.VideoTaskList
	request("GET", "/api/admin/video-tasks", "", admin.Token, &videoList)
	if videoList.Total != 1 || len(videoList.Items) != 1 || videoList.Items[0].AmountCNY != 1.5 {
		t.Errorf("admin video history lost: %d", videoList.Total)
	}
	var list model.CanvasImageTaskList
	dates := "from=" + day + "&to=" + day
	request("GET", "/api/admin/image-tasks?"+dates, "", admin.Token, &list)
	if list.Total != len(images) {
		t.Errorf("admin image history: %d, want %d", list.Total, len(images))
	}
	request("GET", "/api/admin/image-tasks?"+dates+"&page=2&pageSize=1", "", admin.Token, &list)
	if len(list.Items) != 1 || list.Items[0].ID != "img-1999" || list.Total != len(images) {
		t.Fatal("incorrect page for images with identical timestamps")
	}
	seen := map[string]bool{}
	for page := 1; page <= 5; page++ {
		var rows []model.CanvasImageTask
		request("GET", fmt.Sprintf("/api/admin/image-tasks/export?%s&pageSize=500&page=%d", dates, page), "", admin.Token, &rows)
		if len(rows) > 500 {
			t.Errorf("export ignored page size: %d", len(rows))
			break
		}
		for _, row := range rows {
			if row.ID == images[0].ID && (!row.HasImage || row.ImageURL != "" || len(row.ImageURLs) != 0) {
				t.Error("inline image must export a media reference, not the image payload")
			}
			if seen[row.ID] || row.AmountCNY != 0.01 || row.UserID != admin.User.ID {
				t.Fatalf("duplicate or invalid export row: %s", row.ID)
			}
			seen[row.ID] = true
		}
	}
	if len(seen) != len(images) {
		t.Errorf("exported %d distinct rows, want %d", len(seen), len(images))
	}
	for _, query := range []model.Query{{}, {Page: 1, PageSize: model.MaxPageSize + 1}} {
		if _, err := service.ExportAdminCanvasImageTasks(query); err == nil {
			t.Error("invalid image export pagination returned partial data")
		}
		if _, err := service.ExportAdminVideoTasks(query); err == nil {
			t.Error("invalid video export pagination returned partial data")
		}
	}
	for _, cleanup := range []func(string) error{repository.CleanupDeletedImageGenerationLogs, repository.CleanupDeletedVideoGenerationLogs} {
		if err := cleanup("9999-01-01"); err != nil {
			t.Fatal(err)
		}
	}
	if rows, err := service.BatchUserCanvasImageTasks(admin.User.ID, []string{images[0].ID}); err != nil || len(rows) != 0 {
		t.Error("hidden task reappeared after cleanup", err)
	}
	failed, err := service.CreateVideoTask(service.VideoTaskCreateInput{ClientTaskID: "failed", UserID: user.ID, UserDisplayName: user.Username, Model: "failed-video", Billing: &model.ModelChannelBilling{Unit: "request", UnitPriceCNY: 5}})
	if err != nil || failed.AmountCNY != 5 {
		t.Fatal("missing initial estimate", err)
	}
	if err := service.UpdateVideoTaskFromPoll(failed, service.VideoTaskPollUpdate{Status: "failed"}); err != nil {
		t.Fatal(err)
	}
	if saved, found, err := repository.GetVideoTask(failed.ID); err != nil || !found || saved.AmountCNY != 0 || saved.CostSource != "" {
		t.Fatal("failed video kept its estimate", err)
	}
	for index, points := range []float64{0, 23} {
		audio := model.CanvasAudioTask{ID: fmt.Sprintf("audio-%d", index), CreatedAt: stamp, CompletedAt: old, Model: "speech", UserID: user.ID, UserDisplayName: user.Username, Status: "completed", CostSource: "actual", UpstreamPoints: points}
		if err := db.Create(&audio).Error; err != nil {
			t.Fatal(err)
		}
	}
	for index, path := range []string{"/chat/completions", "/images/generations"} {
		service.SaveAICallLog(service.AICallLogInput{Endpoint: path, Method: "POST", Model: "text", UserID: user.ID, UserDisplayName: user.Username, Status: 200, ResponseBody: `{"usage":{"credits":45}}`, Billing: &model.ModelChannelBilling{CostPath: "usage.credits", PointsPerCNY: 100}})
		var logs model.AICallLogList
		request("GET", "/api/admin/ai-logs?pageSize=1", "", admin.Token, &logs)
		if logs.Total != index+1 || len(logs.Items) != 1 || !strings.Contains(logs.Items[0].ResponseBody, "credits") {
			t.Fatal("log append or page contents missing")
		}
	}
	var logs model.AICallLogList
	request("GET", "/api/admin/ai-logs?keyword=GENERATIONS", "", admin.Token, &logs)
	if logs.Total != 1 || len(logs.Items) != 1 || logs.Items[0].Endpoint != "/images/generations" {
		t.Fatal("keyword filter returned incorrect log")
	}
	for _, endpoint := range []string{"ai-logs", "image-tasks"} {
		var page struct {
			Items []any
			Total int
		}
		request("GET", "/api/admin/"+endpoint+"?page=9223372036854775807&pageSize=20", "", admin.Token, &page)
		if page.Total == 0 || page.Items == nil || len(page.Items) != 0 {
			t.Fatal(endpoint, "expected empty page with total", page.Total, len(page.Items))
		}
	}
	var groups []model.UsageSummary
	request("GET", "/api/admin/ai-logs?type=usage&"+dates, "", admin.Token, &groups)
	if len(groups) != 5 {
		t.Fatalf("got %d usage groups: %+v", len(groups), groups)
	}
	expected := map[string]struct {
		count, actualCount, estimatedCount int
		actual, estimated                  float64
	}{
		"fixture-image": {2001, 0, 2001, 0, 20.01},
		"fixture-video": {1, 1, 0, 1.5, 0},
		"failed-video":  {1, 0, 0, 0, 0},
		"speech":        {2, 1, 0, 0, 0},
		"text":          {1, 1, 0, 0.45, 0},
	}
	for _, group := range groups {
		want := expected[group.Model]
		delete(expected, group.Model)
		if group.Date != day || group.Count != want.count || group.ActualCount != want.actualCount || group.EstimatedCount != want.estimatedCount || group.Actual != want.actual || group.Estimated != want.estimated {
			t.Errorf("usage mismatch: %+v", group)
		}
	}
	streams := map[string]string{
		"stream-failed":     `{"type":"response.failed"}`,
		"stream-incomplete": `{"type":"response.incomplete"}`,
		"stream-unknown":    `{"type":"response.created"}`,
		"stream-empty":      `{"type":"response.completed"}`,
		"stream-cancelled":  `{"type":"response.completed","response":{"status":"cancelled","output":[]}}`,
		"stream-completed":  `{"type":"response.completed","response":{"status":"completed","output":[]}}`,
		"stream-real":       `{"type":"response.completed","response":{"status":"completed","output":[],"usage":{"credits":25}}}`,
		"chat-length":       `{"choices":[{"finish_reason":"length"}]}`,
		"chat-filter":       `{"choices":[{"finish_reason":"content_filter"}]}`,
		"chat-limit":        `{"choices":[{"finish_reason":"max_tokens"}]}`,
		"chat-no-finish":    `{"choices":[{"finish_reason":null}]}`,
		"chat-stop":         `{"choices":[{"finish_reason":"stop"}]}`,
		"chat-real":         `{"choices":[{"finish_reason":"stop"}]}` + "\n\ndata: " + `{"choices":[],"usage":{"credits":25}}`,
		"chat-zero":         `{"choices":[{"finish_reason":"stop"}],"usage":{"credits":0}}`,
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, req *http.Request) {
		var input struct{ Model string }
		if err := json.NewDecoder(req.Body).Decode(&input); err != nil {
			t.Error(err)
			return
		}
		if event, ok := streams[input.Model]; ok {
			writer.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintf(writer, ": %s\n\ndata: %s\n\n", strings.Repeat("x", 70000), event)
			if strings.HasPrefix(input.Model, "chat-") {
				fmt.Fprint(writer, "data: [DONE]\n\n")
			}
			return
		}
		writer.Header().Set("Content-Type", "application/json")
		fmt.Fprint(writer, `{"data":[{"b64_json":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}],"usage":{"credits":25}}`)
	}))
	defer upstream.Close()
	channel := model.ModelChannel{ID: "usage", Name: "fixture", Protocol: "openai", BaseURL: upstream.URL, APIKey: rand.Text(), Enabled: true, Weight: 1,
		Models: []string{"media-chat", "media-responses"},
		Billing: &model.ModelChannelBilling{Unit: "request", UnitPriceCNY: 2, CostPath: "usage.credits", PointsPerCNY: 100}}
	for name := range streams {
		channel.Models = append(channel.Models, name)
	}
	if _, err := repository.SaveSettings(model.Settings{Private: model.PrivateSetting{Channels: []model.ModelChannel{channel}}}, stamp); err != nil {
		t.Fatal(err)
	}
	for name, endpoint := range map[string]string{"media-chat": "/chat/completions", "media-responses": "/responses"} {
		body := fmt.Sprintf(`{"channelId":"usage","endpoint":%q,"clientTaskId":%q,"request":{"model":%q}}`, endpoint, name, name)
		request("POST", "/api/v1/canvas/image-tasks", body, admin.Token, nil)
		deadline := time.Now().Add(5 * time.Second)
		for {
			task, found, err := service.GetUserCanvasImageTask(admin.User.ID, name)
			if err != nil || !found || task.Status == "failed" || time.Now().After(deadline) {
				t.Fatalf("%s image status=%s found=%t err=%v", name, task.Status, found, err)
			}
			if task.Status == "completed" {
				var replay struct{ ID, Status string }
				request("POST", "/api/v1/canvas/image-tasks", body, admin.Token, &replay)
				if replay.ID != name || replay.Status != task.Status {
					t.Fatalf("replayed image request returned %+v", replay)
				}
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	for name, event := range streams {
		endpoint := "/api/v1/responses"
		if strings.HasPrefix(name, "chat-") {
			endpoint = "/api/v1/chat/completions"
		}
		req, err := http.NewRequest("POST", server.URL+endpoint, strings.NewReader(fmt.Sprintf(`{"model":%q,"stream":true}`, name)))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+admin.Token)
		req.Header.Set("X-Model-Channel-ID", channel.ID)
		req.Header.Set("Content-Type", "application/json")
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var body strings.Builder
		_, err = io.Copy(&body, res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != 200 || body.Len() < 70000 || !strings.Contains(body.String(), event) {
			t.Fatalf("%s stream not forwarded: %d bytes, %v", name, body.Len(), err)
		}
	}
	request("GET", "/api/admin/ai-logs?type=usage&"+dates, "", admin.Token, &groups)
	for _, name := range channel.Models {
		var calls, estimates, actuals int
		var actual, estimated float64
		for _, group := range groups {
			if group.Model == name {
				calls += group.Count
				estimates += group.EstimatedCount
				actuals += group.ActualCount
				actual += group.Actual
				estimated += group.Estimated
				if strings.HasPrefix(name, "media-") && (group.Kind != "图片" || group.Actual != 0.25) {
					t.Errorf("%s unexpected %s fee %v", name, group.Kind, group.Actual)
				}
			}
		}
		var wantEstimates, wantActuals int
		var wantAmount float64
		switch name {
		case "stream-completed", "chat-stop":
			wantEstimates = 1
		case "media-chat", "media-responses", "chat-real", "stream-real":
			wantActuals, wantAmount = 1, 0.25
		case "chat-zero":
			wantActuals = 1
		}
		if calls != 1 || estimates != wantEstimates || estimated != float64(wantEstimates)*2 || actuals != wantActuals || actual != wantAmount {
			t.Errorf("%s calls=%d estimated=%d/%g actual=%d/%g", name, calls, estimates, estimated, actuals, actual)
		}
	}
	if err := db.Create(&model.CanvasAudioTask{ID: "active-audio", Status: "running", UserID: user.ID, CreatedAt: stamp}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.VideoTask{ID: "active-video", Status: "processing", UserID: user.ID, CreatedAt: stamp}).Error; err != nil {
		t.Fatal(err)
	}
	service.StartVideoTaskPoller(func(context.Context, model.VideoTask) (service.VideoTaskPollUpdate, error) {
		return service.VideoTaskPollUpdate{Status: "completed"}, nil
	})
	deadline := time.Now().Add(3 * time.Second)
	for {
		task, found, err := repository.GetVideoTask("active-video")
		if err != nil || !found || time.Now().After(deadline) {
			t.Fatal("poll did not complete", err)
		}
		if task.Status == "completed" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, found, err := repository.GetVideoTask(video.ID); err != nil || !found {
		t.Fatal("poll removed old video", err)
	}
	if _, found, err := repository.GetUserCanvasAudioTask(user.ID, "audio-0"); err != nil || !found {
		t.Fatal("poll removed old audio", err)
	}
	t.Logf("retained history, exported %d unique images, checked %d usage groups", len(seen), len(groups))
}
