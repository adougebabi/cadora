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

// cadora: T-910 C2
func TestT910FailedCheckIncludesCurrentRealAPIProcessLog(t *testing.T) {
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("locate test source")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(source), "../.."))
	temp := t.TempDir()
	// As in acceptance, where the suite itself runs next to an outer API service with its own log (T-958).
	t.Setenv("CADORA_API_LOG", filepath.Join(temp, "outer-api.log"))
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
	rep := newReporter(nil, "T-910", nil)
	start := strconv.Quote(binary) + " server --seed demo --data " + strconv.Quote(data) + " --addr 127.0.0.1:{{port:api}}"
	recipe, err := parseRecipe([]byte(fmt.Sprintf("services:\n  - name: api\n    start: %q\n    log: %q\n    health: /healthz\n    timeout: 45\n", start, logPath)))
	if err != nil {
		t.Fatal(err)
	}
	e, failed := startEnv(ctx, root, recipe, rep)
	if failed != nil {
		t.Fatalf("start real API service: %+v", failed)
	}
	defer e.stop()
	if _, err := os.Stat(logPath); err != nil {
		t.Fatalf("real API process log was not created: %v", err)
	}

	base := "http://127.0.0.1:" + strconv.Itoa(e.ports["api"])
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 5 * time.Second}
	csrf := ""
	post := func(path, body string) []byte {
		t.Helper()
		request, err := http.NewRequest(http.MethodPost, base+path, strings.NewReader(body))
		if err != nil {
			t.Fatalf("create POST %s: %v", path, err)
		}
		request.Header.Set("Content-Type", "application/json")
		if csrf != "" {
			request.Header.Set("X-CSRF-Token", csrf)
		}
		res, err := client.Do(request)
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
	loginBody := post("/api/v1/login", `{"user":"verify","password":"verify-password-123"}`)
	var login struct {
		CSRF string `json:"csrf"`
	}
	if err := json.Unmarshal(loginBody, &login); err != nil || login.CSRF == "" {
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
	joinBody, _ := json.Marshal(map[string]any{"invite": invite.Code, "name": "T-910 live API regression", "slots": 1})
	if err := json.Unmarshal(post("/space/v1/join", string(joinBody)), &joined); err != nil || joined.Token == "" {
		t.Fatalf("join real API: token=%q err=%v", joined.Token, err)
	}
	request, _ := http.NewRequest(http.MethodPost, base+"/space/v1/hello", strings.NewReader(fmt.Sprintf(`{"version":"v1","detected":{"revision":13,"features":17}}`)))
	request.Header.Set("Authorization", "Bearer "+joined.Token)
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("abnormal capability hello returned %d", response.StatusCode)
	}

	want := fmt.Sprintf("space %s reported invalid capabilities:", joined.SpaceID)
	// The service log reaches the file through tee, so it can land after the HTTP response (T-958). The
	// assertion below still fails when the record never arrives.
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if raw, _ := os.ReadFile(logPath); strings.Contains(string(raw), want) {
			break
		}
	}
	got := e.checkOnce(ctx, model.Check{ID: "capability-report", Run: "exit 1"}, rep)
	if got.Status != "fail" || !strings.Contains(got.Summary, want) || !strings.Contains(got.Output, want) {
		t.Fatalf("failed check omitted the real API process record %q: status=%q summary=%q output=%q", want, got.Status, got.Summary, got.Output)
	}
}
