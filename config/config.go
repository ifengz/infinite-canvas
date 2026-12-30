package config

import (
	"crypto/rand"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"
)

type Config struct {
	Host                string `env:"HOST" envDefault:"127.0.0.1"`
	Port                string `env:"PORT" envDefault:"8080"`
	AdminUsername       string `env:"ADMIN_USERNAME" envDefault:"admin"`
	AdminPassword       string `env:"ADMIN_PASSWORD" envDefault:"infinite-canvas"`
	JWTSecret           string `env:"JWT_SECRET" envDefault:"infinite-canvas"`
	JWTExpireHours      int    `env:"JWT_EXPIRE_HOURS" envDefault:"168"`
	StorageDriver       string `env:"STORAGE_DRIVER" envDefault:"sqlite"`
	DatabaseDSN         string `env:"DATABASE_DSN" envDefault:"data/infinite-canvas.db"`
	LinuxDoAuthorizeURL string `env:"LINUX_DO_AUTHORIZE_URL" envDefault:"https://connect.linux.do/oauth2/authorize"`
	LinuxDoTokenURL     string `env:"LINUX_DO_TOKEN_URL" envDefault:"https://connect.linux.do/oauth2/token"`
	LinuxDoUserInfoURL  string `env:"LINUX_DO_USERINFO_URL" envDefault:"https://connect.linux.do/api/user"`
	AILogDir            string `env:"AI_LOG_DIR" envDefault:"data/logs/ai-calls"`
}

var Cfg Config

func Load() error {
	_ = godotenv.Load()
	if err := env.Parse(&Cfg); err != nil {
		return err
	}
	normalizeDockerSQLiteDSN("/app/data")
	return resolveJWTSecret()
}

// resolveJWTSecret 在未显式配置 JWT_SECRET 时复用本地持久化的随机密钥，避免后端重启导致全部登录态失效。
func resolveJWTSecret() error {
	if strings.TrimSpace(Cfg.JWTSecret) != "" && Cfg.JWTSecret != "infinite-canvas" {
		return nil
	}
	dsn := Cfg.DatabaseDSN
	if index := strings.Index(dsn, "?"); index >= 0 {
		dsn = dsn[:index]
	}
	dir := "data"
	driver := strings.ToLower(strings.TrimSpace(Cfg.StorageDriver))
	if (driver == "" || driver == "sqlite") && dsn != "" && dsn != ":memory:" && !strings.HasPrefix(dsn, "file:") {
		dir = filepath.Dir(dsn)
	}
	path := filepath.Join(dir, ".jwt-secret")
	if saved := readJWTSecret(path); saved != "" {
		Cfg.JWTSecret = saved
		return nil
	}
	secret, err := randomSecret()
	if err != nil {
		return err
	}
	Cfg.JWTSecret = secret
	// 持久化失败（如只读文件系统）时退化为当前进程内有效，不阻塞启动。
	if err := os.MkdirAll(dir, 0755); err == nil {
		// 先写临时文件再硬链接到目标，避免崩溃留下残缺密钥；多实例并发时只有第一个链接成功，其余复用已有密钥。
		tmp, tmpErr := os.CreateTemp(dir, ".jwt-secret-*")
		if tmpErr == nil {
			_, writeErr := tmp.WriteString(secret)
			closeErr := tmp.Close()
			if writeErr == nil && closeErr == nil {
				if linkErr := os.Link(tmp.Name(), path); linkErr != nil {
					if saved := readJWTSecret(path); saved != "" {
						Cfg.JWTSecret = saved
					} else {
						_ = os.WriteFile(path, []byte(secret), 0600)
					}
				}
			}
			_ = os.Remove(tmp.Name())
		}
	}
	return nil
}

func readJWTSecret(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	saved := strings.TrimSpace(string(raw))
	decoded, err := base64.RawURLEncoding.DecodeString(saved)
	if err != nil || len(decoded) != 32 {
		return ""
	}
	return saved
}

func normalizeDockerSQLiteDSN(appDataDir string) {
	driver := strings.ToLower(strings.TrimSpace(Cfg.StorageDriver))
	if driver != "" && driver != "sqlite" {
		return
	}
	dsn := strings.TrimSpace(Cfg.DatabaseDSN)
	if dsn == "" || dsn == ":memory:" || strings.HasPrefix(dsn, "file:") {
		return
	}
	pathPart, suffix := dsn, ""
	if index := strings.Index(dsn, "?"); index >= 0 {
		pathPart = dsn[:index]
		suffix = dsn[index:]
	}
	if filepath.IsAbs(pathPart) {
		return
	}
	slashPath := filepath.ToSlash(pathPart)
	if slashPath != "data" && !strings.HasPrefix(slashPath, "data/") {
		return
	}
	if _, err := os.Stat(appDataDir); err != nil {
		return
	}
	Cfg.DatabaseDSN = filepath.Join(filepath.Dir(appDataDir), filepath.FromSlash(slashPath)) + suffix
}

func randomSecret() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
