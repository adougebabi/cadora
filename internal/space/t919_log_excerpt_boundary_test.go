package space

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

func assertNoExcerptForUnreadableLog(t *testing.T, mode os.FileMode) {
	t.Helper()
	staleLog := filepath.Join(t.TempDir(), "stale-api.log")
	if err := os.WriteFile(staleLog, []byte("space stale reported invalid capabilities: old process record\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CADORA_API_LOG", staleLog)
	logPath := filepath.Join(t.TempDir(), "api.log")
	if err := os.WriteFile(logPath, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(logPath, mode); err != nil {
		t.Fatal(err)
	}
	if mode == 0000 {
		if _, err := os.ReadFile(logPath); err == nil {
			t.Skip("current process can read mode-000 file (for example, running as root); EACCES cannot be induced with file permissions")
		} else if !os.IsPermission(err) {
			t.Fatalf("read mode-000 log: want EACCES, got %v", err)
		}
	}
	e := &verifyEnv{work: t.TempDir(), logs: map[string]string{"api": logPath}, names: []string{"api"}}
	got := e.checkOnce(context.Background(), model.Check{ID: "failure", Run: "exit 1"}, newReporter(nil, "T-975", nil))
	if got.Status != "fail" {
		t.Fatalf("check status = %q, want fail: %+v", got.Status, got)
	}
	if strings.Contains(got.Summary, "API 服务进程日志关键行：") || strings.Contains(got.Output, "API 服务进程日志关键行：") {
		t.Fatalf("failed check contains empty log excerpt heading: summary=%q output=%q", got.Summary, got.Output)
	}
}

// cadora: T-975 C1
func TestT919LogExcerptEmptyFile(t *testing.T) {
	assertNoExcerptForUnreadableLog(t, 0600)
}

// cadora: T-975 C2
func TestT919LogExcerptUnreadableFile(t *testing.T) {
	assertNoExcerptForUnreadableLog(t, 0000)
}

// cadora: T-975 C3
func TestT919RealAPIRestartPersistence(t *testing.T) {
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("locate test source")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(source), "../.."))
	temp := t.TempDir()
	binary := filepath.Join(temp, "cadora")
	build := exec.Command("go", "build", "-buildvcs=false", "-o", binary, "./cmd/cadora")
	build.Dir = root
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build real API service: %v\n%s", err, out)
	}
	data := filepath.Join(temp, "data")
	setPassword := exec.Command(binary, "user", "set-password", "verify", "--data", data)
	setPassword.Stdin = strings.NewReader("verify-password-123\n")
	if out, err := setPassword.CombinedOutput(); err != nil {
		t.Fatalf("prepare real API account: %v\n%s", err, out)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	logPath := filepath.Join(temp, "api.log")
	start := strconv.Quote(binary) + " server --seed demo --data " + strconv.Quote(data) + " --addr 127.0.0.1:{{port:api}}"
	recipe, err := parseRecipe([]byte(fmt.Sprintf("services:\n  - name: api\n    start: %q\n    log: %q\n    health: /healthz\n    timeout: 45\n", start, logPath)))
	if err != nil {
		t.Fatal(err)
	}
	rep := newReporter(nil, "T-975", nil)
	e, failed := startEnv(ctx, root, recipe, rep)
	if failed != nil {
		t.Fatalf("start real API service: %+v", failed)
	}
	defer e.stop()
	base := "http://127.0.0.1:" + strconv.Itoa(e.ports["api"])
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 5 * time.Second}
	csrf := ""
	post := func(path, body string) []byte {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, base+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatalf("POST %s: %v", path, err)
		}
		defer res.Body.Close()
		var out bytes.Buffer
		_, _ = out.ReadFrom(res.Body)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("POST %s returned %d: %s", path, res.StatusCode, out.String())
		}
		return out.Bytes()
	}
	var login struct {
		CSRF string `json:"csrf"`
	}
	if err := json.Unmarshal(post("/api/v1/login", `{"user":"verify","password":"verify-password-123"}`), &login); err != nil || login.CSRF == "" {
		t.Fatalf("login csrf=%q err=%v", login.CSRF, err)
	}
	csrf = login.CSRF
	var invite struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(post("/api/v1/spaces/invites", `{}`), &invite); err != nil || invite.Code == "" {
		t.Fatalf("invite code=%q err=%v", invite.Code, err)
	}
	var joined struct {
		SpaceID string `json:"spaceId"`
		Token   string `json:"token"`
	}
	joinBody, _ := json.Marshal(map[string]any{"invite": invite.Code, "name": "T-975 restart persistence", "slots": 1})
	if err := json.Unmarshal(post("/space/v1/join", string(joinBody)), &joined); err != nil || joined.Token == "" {
		t.Fatalf("join token=%q err=%v", joined.Token, err)
	}
	req, _ := http.NewRequest(http.MethodPost, base+"/space/v1/hello", strings.NewReader(`{"version":"v1","detected":{"revision":13,"features":17}}`))
	req.Header.Set("Authorization", "Bearer "+joined.Token)
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("invalid capability hello returned %d", res.StatusCode)
	}
	want := fmt.Sprintf("space %s reported invalid capabilities:", joined.SpaceID)
	if err := waitForLog(logPath, want); err != nil {
		t.Fatal(err)
	}
	port := e.ports["api"]
	e.stop()
	if e.ports["api"] != port {
		t.Fatal("API port changed before restart")
	}
	if failed := e.startService(ctx, recipe.Services[0], rep); failed != nil {
		t.Fatalf("restart real API on same port: %+v", failed)
	}
	contents, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatalf("read API log after restart: %v", err)
	}
	if !strings.Contains(string(contents), want) {
		t.Fatalf("restart overwrote pre-restart API record %q; log=%q", want, contents)
	}
}

func waitForLog(path, want string) error {
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		contents, err := os.ReadFile(path)
		if err == nil && strings.Contains(string(contents), want) {
			return nil
		}
		time.Sleep(20 * time.Millisecond)
	}
	return fmt.Errorf("API log did not contain %q", want)
}
