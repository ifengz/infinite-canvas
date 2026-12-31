package repository_test

import (
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestDesktopOwnerAndLateResult(t *testing.T) {
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:"}
	task := model.CanvasImageTask{ID: "desktop-cancel", UserID: "canvas-owner", Source: "canvas", Model: model.DesktopLayers, Status: "processing"}
	if _, err := repository.SaveCanvasImageTask(task); err != nil {
		t.Fatal(err)
	}
	if _, found, err := repository.GetUserCanvasImageTask("other", task.ID); err != nil || found {
		t.Fatalf("other user: found=%t err=%v", found, err)
	}
	for _, user := range []string{"other", task.UserID} {
		stopped, _, err := repository.StopCanvasTask(user, task.ID, task.Source, &model.CanvasImageTask{}, time.Now())
		if err != nil || stopped != (user == task.UserID) {
			t.Fatalf("cancel by %s: stopped=%t err=%v", user, stopped, err)
		}
	}
	task.Status = "completed"
	task.ImageURLs = []string{"late-background", "late-middle", "late-subject"}
	if _, err := repository.UpdateCanvasImageTask(task); err != nil {
		t.Fatal(err)
	}
	saved, found, err := repository.GetUserCanvasImageTask(task.UserID, task.ID)
	if err != nil || !found || saved.Status != "cancelled" || len(saved.ImageURLs) != 0 {
		t.Fatalf("late result: found=%t status=%s layers=%d err=%v", found, saved.Status, len(saved.ImageURLs), err)
	}
}

func TestFailInterruptedCanvasTasks(t *testing.T) {
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:"}
	db, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.User{ID: "owner", Username: "owner", Credits: 7}).Error; err != nil {
		t.Fatal(err)
	}
	for _, task := range []model.CanvasImageTask{
		{ID: "running", UserID: "owner", Status: "running", Credits: 3},
		{ID: "queued", UserID: "owner", Status: "queued", Credits: 3},
		{ID: "refunded", UserID: "owner", Status: "processing", Credits: 3},
		{ID: "workflow", UserID: "owner", Status: "running", WorkflowRef: "workflow"},
		{ID: "done", UserID: "owner", Status: "completed"},
	} {
		if err := db.Create(&task).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Create(&model.CanvasAudioTask{ID: "audio", UserID: "owner", Status: "processing"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&[]model.CreditLog{
		{ID: "paid", UserID: "owner", RelatedID: "running", Type: model.CreditLogTypeAIConsume, Amount: -3},
		{ID: "other", UserID: "other", RelatedID: "running", Type: model.CreditLogTypeAIConsume, Amount: -7},
		{ID: "spent", UserID: "owner", RelatedID: "refunded", Type: model.CreditLogTypeAIConsume, Amount: -3},
		{ID: "returned", UserID: "owner", RelatedID: "refunded", Type: model.CreditLogTypeAIRefund, Amount: 3},
	}).Error; err != nil {
		t.Fatal(err)
	}

	if err := repository.FailInterruptedCanvasTasks("2"); err != nil {
		t.Fatal(err)
	}
	if err := repository.FailInterruptedCanvasTasks("3"); err != nil {
		t.Fatal(err)
	}
	var owner model.User
	if err := db.First(&owner, "id = ?", "owner").Error; err != nil || owner.Credits != 10 {
		t.Fatalf("unexpected balance after repeated recovery: %v, err=%v", owner.Credits, err)
	}
	var refunds []model.CreditLog
	if err := db.Where("related_id = ? AND type = ?", "running", model.CreditLogTypeAIRefund).Find(&refunds).Error; err != nil || len(refunds) != 1 || refunds[0].Amount != 3 || refunds[0].Balance != 10 {
		t.Fatalf("unexpected refunds: %+v, err=%v", refunds, err)
	}

	var running, workflow, done model.CanvasImageTask
	var audio model.CanvasAudioTask
	db.First(&running, "id = ?", "running")
	db.First(&workflow, "id = ?", "workflow")
	db.First(&done, "id = ?", "done")
	db.First(&audio, "id = ?", "audio")
	if running.Status != "failed" || running.Error == "" || running.CompletedAt != "2" || running.Credits != 0 {
		t.Fatalf("interrupted task not failed: %+v", running)
	}
	if workflow.Status != "running" || done.Status != "completed" {
		t.Fatalf("resumable or finished task changed: %+v %+v", workflow, done)
	}
	if audio.Status != "failed" {
		t.Fatalf("interrupted audio task not failed: %+v", audio)
	}
}
