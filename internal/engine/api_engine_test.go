package engine

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The API engine is the fourth built-in engine: listed with the three CLI engines, registered, and reserved.
func TestAPIEngineIsBuiltin(t *testing.T) {
	if strings.Join(ListedBuiltins, ",") != "claude,codex,antigravity,api" {
		t.Fatalf("listed built-ins %v", ListedBuiltins)
	}
	e, ok := Get(APIEngineKey)
	if !ok || e.Info().Label != APIEngineLabel || !e.Available() || !Builtin(APIEngineKey) {
		t.Fatalf("registry %v %+v", ok, e)
	}
	if APICapable(APIEngineKey) || Resumable(APIEngineKey) {
		t.Fatal("the API engine is not a CLI engine's API mode and has no CLI session")
	}
}

// It runs with its own settings only (no defaults, no environment key), and the key never shows in the
// events or the result, even when the API echoes it back.
func TestAPIEngineRunKeepsKeyOut(t *testing.T) {
	const key = "sk-ant-api-engine-secret-123456"
	t.Setenv("ANTHROPIC_API_KEY", key)
	var reqs []map[string]any
	var mu sync.Mutex
	srv := fakeAnthropic(t, key, &reqs, &mu)
	defer srv.Close()

	// Incomplete settings: no run, a clear reason, the environment key is not used.
	res, err := APIEngine{Conf: APIConfig{BaseURL: srv.URL, Key: key}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p", Model: "claude-opus-5-5"}, make(chan Event, 100))
	if err != nil || res.OK || !strings.Contains(res.Summary, "API 引擎还没配置完整") || !strings.Contains(res.Summary, "缺 模型") ||
		!strings.Contains(res.Summary, "设置 → 引擎 → API 引擎") || res.Failure != FailureConfig || len(reqs) != 0 {
		t.Fatalf("incomplete: %+v %v reqs=%d", res, err, len(reqs))
	}

	events := make(chan Event, 200)
	res, err = APIEngine{Conf: APIConfig{Protocol: "anthropic", BaseURL: srv.URL + "/", Key: key, Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "写 hello.txt"}, events)
	close(events)
	if err != nil || !res.OK {
		t.Fatalf("run %+v %v", res, err)
	}
	var log []string
	for e := range events {
		log = append(log, e.Text)
	}
	raw, _ := json.Marshal(res)
	if strings.Contains(strings.Join(log, "\n"), key) || strings.Contains(string(raw), key) {
		t.Fatal("key in events or result")
	}
	if !strings.Contains(log[0], "API 引擎") {
		t.Fatalf("first log line %q", log[0])
	}

	// A wrong key: the API echoes it in its error; the run stops as the API engine's auth limit, redacted.
	events = make(chan Event, 50)
	const wrong = "sk-wrong-key-echoed-back-987654"
	res, _ = APIEngine{Conf: APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: wrong, Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p"}, events)
	close(events)
	log = nil
	for e := range events {
		log = append(log, e.Text)
	}
	raw, _ = json.Marshal(res)
	if !res.QuotaHit || res.Quota == nil || res.Quota.Source != "api_auth" || res.Failure != FailureAuth {
		t.Fatalf("auth stop %+v", res)
	}
	if strings.Contains(string(raw), wrong) || strings.Contains(strings.Join(log, "\n"), wrong) {
		t.Fatalf("echoed key kept: %s / %v", raw, log)
	}
}

func TestNormalizeProtocol(t *testing.T) {
	for in, want := range map[string]string{"": "anthropic", "Anthropic": "anthropic", "openai": "openai", "OpenAI-compatible": "openai", "gemini": ""} {
		if got := NormalizeProtocol(in); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
}

// C1/C5: a task on the API engine runs through the model API alone. No CLI is on the PATH, the settings carry
// no mode switch, and the usage comes back for the ledger.
func TestAPIEngineRunsWithoutCLIOrModeSwitch(t *testing.T) {
	var reqs []map[string]any
	var mu sync.Mutex
	srv := fakeAnthropic(t, "sk-engine-1234567890", &reqs, &mu)
	defer srv.Close()
	t.Setenv("PATH", "/usr/bin:/bin")
	for _, bin := range []string{"claude", "codex", "antigravity"} {
		if _, err := exec.LookPath(bin); err == nil {
			t.Skipf("%s is on the reduced PATH", bin)
		}
	}
	conf := APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: "sk-engine-1234567890", Model: "claude-opus-5-5"}
	if conf.APIOn() {
		t.Fatal("the API engine's settings must not need the CLI engines' mode switch")
	}
	dir := t.TempDir()
	res, err := APIEngine{Conf: conf}.Run(context.Background(), Invocation{Dir: dir, Prompt: "写 hello.txt"}, make(chan Event, 100))
	if err != nil || !res.OK || res.Failure != "" {
		t.Fatalf("run %+v %v", res, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "hello.txt")); string(b) != "hi\n" {
		t.Fatalf("file %q", b)
	}
	if u := res.Usage; !u.Known || u.InputTokens == 0 || u.OutputTokens == 0 || u.Model != "claude-opus-5-5" {
		t.Fatalf("usage %+v", u)
	}
	if len(APIEngine{}.Missing()) != 3 || !(APIEngine{}).Available() {
		t.Fatal("an unconfigured API engine is declared but not runnable")
	}
}

// C2: every way the model API refuses maps to a stop cause, and nothing is retried without bound: auth,
// balance and rate limits stop at the first answer, a server that stays down after a few tries.
func TestAPIEngineFailuresStopWithCause(t *testing.T) {
	old := apiRetryPause
	apiRetryPause = time.Millisecond
	defer func() { apiRetryPause = old }()
	cases := []struct {
		status    int
		body      string
		failure   string
		quota     bool
		maxCalls  int32
		inSummary string
	}{
		{401, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`, FailureAuth, true, 1, "API key 无效"},
		{429, `{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}`, FailureRate, true, 1, "限流"},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low"}}`, FailureBalance, true, 1, "余额不足"},
		{503, `{"type":"error","error":{"type":"overloaded_error","message":"overloaded"}}`, FailureNetwork, false, 4, "连不上模型 API"},
	}
	for _, c := range cases {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			w.WriteHeader(c.status)
			io.WriteString(w, c.body)
		}))
		res, err := APIEngine{Conf: APIConfig{BaseURL: srv.URL, Key: "sk-x-1234567890abcdef", Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p"}, make(chan Event, 100))
		srv.Close()
		if err != nil || res.OK || res.Failure != c.failure || res.QuotaHit != c.quota || !strings.Contains(res.Summary, c.inSummary) {
			t.Errorf("%d: %+v %v", c.status, res, err)
		}
		if n := calls.Load(); n != c.maxCalls {
			t.Errorf("%d: %d requests, want %d", c.status, n, c.maxCalls)
		}
	}

	// Nothing listening: a network stop, after the same few tries.
	srv := httptest.NewServer(http.NotFoundHandler())
	base := srv.URL
	srv.Close()
	res, err := APIEngine{Conf: APIConfig{BaseURL: base, Key: "sk-x-1234567890abcdef", Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p"}, make(chan Event, 100))
	if err != nil || res.OK || res.Failure != FailureNetwork || res.QuotaHit || !strings.Contains(res.Summary, "Base URL") {
		t.Fatalf("unreachable: %+v %v", res, err)
	}
}
