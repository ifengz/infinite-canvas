package config

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/caarlos0/env/v11"
)

func TestHostDefaultsToLoopbackAndAllowsOverride(t *testing.T) {
	previous, had := os.LookupEnv("HOST")
	t.Cleanup(func() {
		if had {
			_ = os.Setenv("HOST", previous)
		} else {
			_ = os.Unsetenv("HOST")
		}
	})
	_ = os.Unsetenv("HOST")
	var cfg Config
	if err := env.Parse(&cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "127.0.0.1" {
		t.Fatalf("default Host = %q, want 127.0.0.1", cfg.Host)
	}
	t.Setenv("HOST", "0.0.0.0")
	cfg = Config{}
	if err := env.Parse(&cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "0.0.0.0" {
		t.Fatalf("override Host = %q, want 0.0.0.0", cfg.Host)
	}
}

func TestNormalizeDockerSQLiteDSNUsesMountedDataDir(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	root := t.TempDir()
	appDataDir := filepath.Join(root, "data")
	if err := os.MkdirAll(appDataDir, 0755); err != nil {
		t.Fatal(err)
	}
	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: "data/infinite-canvas.db?_pragma=busy_timeout(5000)"}

	normalizeDockerSQLiteDSN(appDataDir)

	want := filepath.Join(root, "data", "infinite-canvas.db") + "?_pragma=busy_timeout(5000)"
	if Cfg.DatabaseDSN != want {
		t.Fatalf("DatabaseDSN = %q, want %q", Cfg.DatabaseDSN, want)
	}
}

func TestNormalizeDockerSQLiteDSNLeavesLocalPathWithoutMountedDataDir(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: "data/infinite-canvas.db"}

	normalizeDockerSQLiteDSN(filepath.Join(t.TempDir(), "missing-data"))

	if Cfg.DatabaseDSN != "data/infinite-canvas.db" {
		t.Fatalf("DatabaseDSN = %q, want relative local path", Cfg.DatabaseDSN)
	}
}

func TestResolveJWTSecretPersistsAndReusesGeneratedSecret(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	dsn := filepath.Join(t.TempDir(), "data", "infinite-canvas.db") + "?_pragma=busy_timeout(5000)"

	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: dsn, JWTSecret: "infinite-canvas"}
	if err := resolveJWTSecret(); err != nil {
		t.Fatal(err)
	}
	generated := Cfg.JWTSecret
	if generated == "" || generated == "infinite-canvas" {
		t.Fatalf("JWTSecret = %q, want generated secret", generated)
	}

	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: dsn, JWTSecret: ""}
	if err := resolveJWTSecret(); err != nil {
		t.Fatal(err)
	}
	if Cfg.JWTSecret != generated {
		t.Fatalf("reloaded JWTSecret = %q, want %q", Cfg.JWTSecret, generated)
	}

	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: dsn, JWTSecret: "explicit-secret"}
	if err := resolveJWTSecret(); err != nil {
		t.Fatal(err)
	}
	if Cfg.JWTSecret != "explicit-secret" {
		t.Fatalf("explicit JWTSecret = %q, want explicit-secret", Cfg.JWTSecret)
	}
}

func TestResolveJWTSecretReplacesTruncatedSecret(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	dir := t.TempDir()
	path := filepath.Join(dir, ".jwt-secret")
	if err := os.WriteFile(path, []byte("truncated"), 0600); err != nil {
		t.Fatal(err)
	}
	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(dir, "infinite-canvas.db"), JWTSecret: "infinite-canvas"}
	if err := resolveJWTSecret(); err != nil {
		t.Fatal(err)
	}
	if Cfg.JWTSecret == "truncated" || Cfg.JWTSecret == "infinite-canvas" || readJWTSecret(path) != Cfg.JWTSecret {
		t.Fatalf("JWTSecret = %q, saved = %q, want replaced valid secret", Cfg.JWTSecret, readJWTSecret(path))
	}
}
