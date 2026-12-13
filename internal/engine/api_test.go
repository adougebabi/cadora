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
	"testing"
	"time"
)

func TestClassifyAPIError(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	h := http.Header{}
	h.Set("Retry-After", "30")
	cases := []struct {
		status int
		body   string
		header http.Header
		kind   string
	}{
		{401, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`, nil, "auth"},
		{400, `{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}`, nil, "auth"},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}`, nil, "balance"},
		{429, `{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}`, nil, "balance"},
		{429, `{"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}`, h, "rate_limit"},
		{529, `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`, nil, "transient"},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: too large"}}`, nil, "request"},
	}
	for _, c := range cases {
		hdr := c.header
		if hdr == nil {
			hdr = http.Header{}
		}
		e := classifyAPIError(c.status, []byte(c.body), hdr, now)
		if e.Kind != c.kind {
			t.Errorf("%d %s: kind %s, want %s", c.status, c.body, e.Kind, c.kind)
		}
		if c.kind == "rate_limit" && !e.RetryAt.Equal(now.Add(30*time.Second)) {
			t.Errorf("retry at %v", e.RetryAt)
		}
	}
}

// fakeAnthropic answers like the Messages API: first a write_file + bash tool call, then a final text.
func fakeAnthropic(t *testing.T, key string, reqs *[]map[string]any, mu *sync.Mutex) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != key || r.Header.Get("anthropic-version") == "" {
			w.WriteHeader(401)
			io.WriteString(w, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key `+r.Header.Get("x-api-key")+`"}}`)
			return
		}
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		*reqs = append(*reqs, body)
		n := len(*reqs)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if n == 1 {
			io.WriteString(w, `{"model":"claude-opus-5-5","stop_reason":"tool_use","content":[{"type":"text","text":"我来写文件"},
				{"type":"tool_use","id":"tu1","name":"write_file","input":{"path":"hello.txt","content":"hi\n"}},
				{"type":"tool_use","id":"tu2","name":"bash","input":{"command":"cat hello.txt && echo err >&2"}}],
				"usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":0,"cache_creation_input_tokens":50}}`)
			return
		}
		io.WriteString(w, `{"model":"claude-opus-5-5","stop_reason":"end_turn","content":[{"type":"text","text":"写好了 hello.txt"}],
			"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":150,"cache_creation_input_tokens":0}}`)
	}))
}

func TestAPIRunAnthropic(t *testing.T) {
	var reqs []map[string]any
	var mu sync.Mutex
	srv := fakeAnthropic(t, "sk-test-123", &reqs, &mu)
	defer srv.Close()
	t.Setenv("PATH", "/usr/bin:/bin") // no claude CLI anywhere: API mode must not need it
	if _, err := exec.LookPath("claude"); err == nil {
		t.Skip("a claude binary is on the reduced PATH")
	}
	dir := t.TempDir()
	events := make(chan Event, 100)
	a := API{Engine: "claude", Conf: APIConfig{Mode: "api", Key: "sk-test-123", BaseURL: srv.URL}}
	res, err := a.Run(context.Background(), Invocation{Dir: dir, Prompt: "写一个 hello.txt", Model: "opus"}, events)
	close(events)
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK || res.Summary != "写好了 hello.txt" {
		t.Fatalf("result %+v", res)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, "hello.txt")); string(data) != "hi\n" {
		t.Fatalf("file %q", data)
	}
	if res.Usage.InputTokens != 310 || res.Usage.OutputTokens != 25 || res.Usage.CachedTokens != 150 || !res.Usage.Known {
		t.Fatalf("usage %+v", res.Usage)
	}
	if len(reqs) != 2 {
		t.Fatalf("%d requests", len(reqs))
	}
	if reqs[0]["model"] != "claude-opus-5-5" { // the CLI alias "opus" is not an API model
		t.Fatalf("model %v", reqs[0]["model"])
	}
	// The second request answers both tool calls in one user message, after the assistant turn unchanged.
	msgs := reqs[1]["messages"].([]any)
	last := msgs[len(msgs)-1].(map[string]any)["content"].([]any)
	if len(last) != 2 || !strings.Contains(last[1].(map[string]any)["content"].(string), "hi\nerr") {
		t.Fatalf("tool results %v", last)
	}
	for e := range events {
		if strings.Contains(e.Text, "sk-test-123") {
			t.Fatalf("key in event %q", e.Text)
		}
	}
}

func TestAPIRunErrorsStopWithReason(t *testing.T) {
	for _, c := range []struct {
		status int
		body   string
		source string
		reason string
	}{
		{401, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key sk-bad-999"}}`, "api_auth", "API key 无效"},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low"}}`, "api_balance", "余额不足"},
		{429, `{"type":"error","error":{"type":"rate_limit_error","message":"rate limited"}}`, "api_rate_limit", "限流"},
	} {
		calls := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(c.status)
			io.WriteString(w, c.body)
		}))
		a := API{Engine: "claude", Conf: APIConfig{Mode: "api", Key: "sk-bad-999", BaseURL: srv.URL}}
		res, err := a.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "x"}, nil)
		srv.Close()
		if err != nil {
			t.Fatal(err)
		}
		if !res.QuotaHit || res.Quota == nil || res.Quota.Source != c.source || !strings.Contains(res.Summary, c.reason) {
			t.Fatalf("%d: %+v %+v", c.status, res, res.Quota)
		}
		if calls != 1 {
			t.Fatalf("%d: %d calls, want no retry", c.status, calls)
		}
		if strings.Contains(res.Summary+res.Quota.Raw, "sk-bad-999") {
			t.Fatalf("key leaked: %s / %s", res.Summary, res.Quota.Raw)
		}
		if c.source == "api_rate_limit" && res.ResetAt.IsZero() {
			t.Fatalf("rate limit without retry time")
		}
	}
}

func TestAPIRunOpenAIProtocolAndBoundedRetry(t *testing.T) {
	var n int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n++
		if r.URL.Path != "/chat/completions" || r.Header.Get("Authorization") != "Bearer k" {
			w.WriteHeader(401)
			return
		}
		switch n {
		case 1:
			w.WriteHeader(503) // transient: tried again
			io.WriteString(w, `{"error":{"message":"busy"}}`)
		case 2:
			io.WriteString(w, `{"model":"gpt-5","choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"write_file","arguments":"{\"path\":\"a.txt\",\"content\":\"A\"}"}}]}}],"usage":{"prompt_tokens":10,"completion_tokens":3}}`)
		default:
			var body struct {
				Messages []map[string]any `json:"messages"`
			}
			json.NewDecoder(r.Body).Decode(&body)
			if last := body.Messages[len(body.Messages)-1]; last["role"] != "tool" || last["tool_call_id"] != "c1" {
				w.WriteHeader(400)
				return
			}
			io.WriteString(w, `{"model":"gpt-5","choices":[{"message":{"role":"assistant","content":"done"}}],"usage":{"prompt_tokens":20,"completion_tokens":1}}`)
		}
	}))
	defer srv.Close()
	dir := t.TempDir()
	a := API{Engine: "codex", Conf: APIConfig{Mode: "api", Key: "k", BaseURL: srv.URL}}
	h := apiClient
	defer func() { apiClient = h }()
	res, err := runWithFastRetry(a, Invocation{Dir: dir, Prompt: "x"})
	if err != nil || !res.OK || res.Summary != "done" {
		t.Fatalf("%+v %v", res, err)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, "a.txt")); string(data) != "A" {
		t.Fatalf("file %q", data)
	}
}

// runWithFastRetry runs with the retry pause shortened.
func runWithFastRetry(a API, inv Invocation) (Result, error) {
	old := apiRetryPause
	apiRetryPause = time.Millisecond
	defer func() { apiRetryPause = old }()
	return a.Run(context.Background(), inv, nil)
}

func TestAPIToolPathsStayInside(t *testing.T) {
	dir := t.TempDir()
	tb := apiToolbox{dir: dir}
	if _, err := tb.path("../outside.txt", true); err == nil {
		t.Fatal("wrote outside the directory")
	}
	if _, err := tb.path("/etc/passwd", false); err == nil {
		t.Fatal("read outside the directory")
	}
	ro := apiToolbox{dir: dir, readOnly: true, outDir: filepath.Join(dir, "out")}
	if _, err := ro.path("src/x.go", true); err == nil {
		t.Fatal("read-only run wrote into the repository")
	}
	if _, err := ro.path(filepath.Join(dir, "out", "report.md"), true); err != nil {
		t.Fatal(err)
	}
}

func TestAPIWithoutKey(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	a := API{Engine: "claude", Conf: APIConfig{Mode: "api"}}
	if a.Available() {
		t.Fatal("available without a key")
	}
	t.Setenv("ANTHROPIC_API_KEY", "from-env")
	if !a.Available() {
		t.Fatal("env key not used")
	}
	if got := APIEnvKeys(); len(got) == 0 || got[0] != "claude" {
		t.Fatalf("env keys %v", got)
	}
}
