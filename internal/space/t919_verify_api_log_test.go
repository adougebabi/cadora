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

// cadora: T-919 C1
// cadora: T-919 C2
func TestT919APILogPersistenceAndRepeatedReports(t *testing.T) {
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

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	logPath := filepath.Join(temp, "cadora-api-{{port:api}}.log")
	rep := newReporter(nil, "T-919", nil)
	start := strconv.Quote(binary) + " server --seed demo --data " + strconv.Quote(data) + " --addr 127.0.0.1:{{port:api}}"
	recipe, err := parseRecipe([]byte(fmt.Sprintf("services:\n  - name: api\n    start: %q\n    log: %q\n    health: /healthz\n    timeout: 45\n", start, logPath)))
	if err != nil {
		t.Fatal(err)
	}

	sendInvalidHello := func(port int, spaceName string) string {
		t.Helper()
		base := "http://127.0.0.1:" + strconv.Itoa(port)
		jar, _ := cookiejar.New(nil)
		client := &http.Client{Jar: jar, Timeout: 5 * time.Second}
		csrf := ""
		post := func(path, body string) []byte {
			t.Helper()
			req, err := http.NewRequest(http.MethodPost, base+path, strings.NewReader(body))
			if err != nil {
				t.Fatalf("create POST %s: %v", path, err)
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
			if _, err := out.ReadFrom(res.Body); err != nil {
				t.Fatalf("read %s response: %v", path, err)
			}
			if res.StatusCode != http.StatusOK {
				t.Fatalf("POST %s returned %d: %s", path, res.StatusCode, out.String())
			}
			return out.Bytes()
		}
		var login struct {
			CSRF string `json:"csrf"`
		}
		if err := json.Unmarshal(post("/api/v1/login", `{"user":"verify","password":"verify-password-123"}`), &login); err != nil || login.CSRF == "" {
			t.Fatalf("login csrf: %q err=%v", login.CSRF, err)
		}
		csrf = login.CSRF
		var invite struct {
			Code string `json:"code"`
		}
		if err := json.Unmarshal(post("/api/v1/spaces/invites", `{}`), &invite); err != nil || invite.Code == "" {
			t.Fatalf("create space invite: code=%q err=%v", invite.Code, err)
		}
		var joined struct {
			SpaceID string `json:"spaceId"`
			Token   string `json:"token"`
		}
		joinBody, _ := json.Marshal(map[string]any{"invite": invite.Code, "name": spaceName, "slots": 1})
		if err := json.Unmarshal(post("/space/v1/join", string(joinBody)), &joined); err != nil || joined.Token == "" {
			t.Fatalf("join real API: token=%q err=%v", joined.Token, err)
		}
		return joined.Token + "|" + joined.SpaceID
	}

	reportInvalidCapabilities := func(port int, token string) {
		t.Helper()
		base := "http://127.0.0.1:" + strconv.Itoa(port)
		client := &http.Client{Timeout: 5 * time.Second}
		req, err := http.NewRequest(http.MethodPost, base+"/space/v1/hello", strings.NewReader(`{"version":"v1","detected":{"revision":13,"features":17}}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("abnormal capability hello returned %d", res.StatusCode)
		}
	}

	// Run 1: start real API, record one invalid capability report, then stop.
	e1, failed := startEnv(ctx, root, recipe, rep)
	if failed != nil {
		t.Fatalf("start real API service (run 1): %+v", failed)
	}
	port := e1.ports["api"]
	expandedLog := e1.logs["api"]
	parts1 := strings.SplitN(sendInvalidHello(port, "T-919 run1"), "|", 2)
	token1, space1 := parts1[0], parts1[1]
	reportInvalidCapabilities(port, token1)
	want1 := fmt.Sprintf("space %s reported invalid capabilities:", space1)
	e1.stop()

	rawBeforeRestart, err := os.ReadFile(expandedLog)
	if err != nil {
		t.Fatalf("read log before restart: %v", err)
	}
	if !strings.Contains(string(rawBeforeRestart), want1) {
		t.Fatalf("expected run 1 record %q in %s before restart", want1, expandedLog)
	}

	// Run 2: restart API on the same port and log path; verify C1 (old record kept) and C2.
	e2 := &verifyEnv{
		work:       root,
		port:       port,
		ports:      map[string]int{"api": port},
		names:      []string{"api"},
		logs:       map[string]string{"api": expandedLog},
		logOffsets: map[string]int64{},
	}
	if failed := e2.startService(ctx, recipe.Services[0], rep); failed != nil {
		t.Fatalf("restart real API service (run 2): %+v", failed)
	}
	defer e2.stop()

	// C1: previous run's log record must still be in the log file after restart.
	rawAfterRestart, err := os.ReadFile(expandedLog)
	if err != nil {
		t.Fatalf("read log after restart: %v", err)
	}
	if !strings.Contains(string(rawAfterRestart), want1) {
		t.Fatalf("C1 failed: log record %q before restart was lost/overwritten after restart", want1)
	}

	// C2 (no new logs yet): leftover records from run 1 must not be excerpted as run 2 records.
	noNewLog := e2.checkOnce(ctx, model.Check{ID: "no-new-log", Run: "exit 1"}, rep)
	if noNewLog.Status != "fail" {
		t.Fatalf("expected fail status, got %q", noNewLog.Status)
	}
	if strings.Contains(noNewLog.Summary, "API 服务进程日志关键行：") || strings.Contains(noNewLog.Summary, want1) || strings.Contains(noNewLog.Output, want1) {
		t.Fatalf("C2 failed: leftover record from previous run was excerpted when current run produced no logs: summary=%q output=%q", noNewLog.Summary, noNewLog.Output)
	}

	// C2 (repeated capability error in current run): all 3 occurrences must appear in excerpt.
	parts2 := strings.SplitN(sendInvalidHello(port, "T-919 run2"), "|", 2)
	token2, space2 := parts2[0], parts2[1]
	for range 3 {
		reportInvalidCapabilities(port, token2)
	}
	want2 := fmt.Sprintf("space %s reported invalid capabilities:", space2)
	repeated := e2.checkOnce(ctx, model.Check{ID: "repeated-cap", Run: "exit 1"}, rep)
	if repeated.Status != "fail" {
		t.Fatalf("expected fail status, got %q", repeated.Status)
	}
	if gotCount := strings.Count(repeated.Summary, want2); gotCount != 3 {
		t.Fatalf("C2 failed: expected 3 occurrences of %q in Summary, got %d; summary=%q", want2, gotCount, repeated.Summary)
	}
	if gotCount := strings.Count(repeated.Output, want2); gotCount != 3 {
		t.Fatalf("C2 failed: expected 3 occurrences of %q in Output, got %d; output=%q", want2, gotCount, repeated.Output)
	}
	if strings.Contains(repeated.Summary, want1) {
		t.Fatalf("C2 failed: old run1 record %q leaked into run2 excerpt: %q", want1, repeated.Summary)
	}

	// C2 (unreadable/missing log): verification continues without empty/broken excerpt.
	e2.stop()
	if err := os.Remove(expandedLog); err != nil {
		t.Fatalf("remove log to simulate unreadable log: %v", err)
	}
	missingLog := e2.checkOnce(ctx, model.Check{ID: "missing-log", Run: "exit 1"}, rep)
	if missingLog.Status != "fail" {
		t.Fatalf("expected fail status with missing log, got %q", missingLog.Status)
	}
	if strings.Contains(missingLog.Summary, "API 服务进程日志关键行：") || strings.Contains(missingLog.Output, "API 服务进程日志关键行：") {
		t.Fatalf("C2 failed: missing log produced empty/broken excerpt heading: summary=%q output=%q", missingLog.Summary, missingLog.Output)
	}
}
