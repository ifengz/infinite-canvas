package repository_test

import (
	"errors"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestCanvasProjectVersion(t *testing.T) {
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: ":memory:"}
	db, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection.SetMaxOpenConns(1)
	defer connection.Close()

	project := model.CanvasProject{UserID: "owner", ID: "project", UpdatedAt: "1", ProjectData: `{"nodes":[]}`}
	save := func(base string, want error) {
		t.Helper()
		got, err := repository.SaveUserCanvasProject(project, base)
		if !errors.Is(err, want) || (err == nil && got.ProjectData != project.ProjectData) {
			t.Fatalf("save %s -> %s: got %q, %v; want %v", base, project.UpdatedAt, got.ProjectData, err, want)
		}
	}
	save("", nil)
	save("", nil)
	project.UpdatedAt, project.ProjectData = "2", `{"nodes":[1]}`
	save("1", nil)
	save("1", nil)
	project.UpdatedAt, project.ProjectData = "3", `{"nodes":[2]}`
	save("1", repository.ErrCanvasConflict)
	save("", repository.ErrCanvasConflict)
	projects, err := repository.SaveUserCanvasProjects(project.UserID, []model.CanvasProject{project})
	if err != nil || len(projects) != 1 || projects[0].UpdatedAt != "2" || projects[0].ProjectData != `{"nodes":[1]}` {
		t.Fatalf("stale write changed the saved canvas: %v, %v", projects, err)
	}
	if err := repository.SoftDeleteUserCanvasProjects(project.UserID, []string{project.ID}, "4"); err != nil {
		t.Fatal(err)
	}
	save("2", repository.ErrCanvasConflict)
	save("", repository.ErrCanvasConflict)
	project.UserID = "other"
	save("", nil)
	ids, err := repository.ListUserCanvasProjectIDs("owner")
	if err != nil || len(ids) != 0 {
		t.Fatalf("deleted or foreign canvas listed: %v, %v", ids, err)
	}
	ids, err = repository.ListUserCanvasProjectIDs("other")
	if err != nil || len(ids) != 1 || ids[0] != project.ID {
		t.Fatalf("missing own canvas: %v, %v", ids, err)
	}
}
