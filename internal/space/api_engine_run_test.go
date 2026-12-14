package space

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// T-217 C1: a dev run on the API engine is done through the model API alone and its commit lands on the
// task branch. Stand-in CLIs on the PATH leave a mark if anything starts them; none may.
func TestAPIEngineDevRunPushesWithoutCLI(t *testing.T) {
	bin := t.TempDir()
	mark := filepath.Join(t.TempDir(), "cli-started")
	for _, name := range []string{"claude", "codex", "antigravity", "opencode"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\ntouch "+mark+"\nexit 1\n"), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	const key = "sk-ant-space-run-0123456789"
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != key {
			w.WriteHeader(401)
			io.WriteString(w, `{"type":"error","error":{"type":"authentication_error","message":"bad key"}}`)
			return
		}
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		if calls.Add(1) == 1 {
			io.WriteString(w, `{"model":"claude-opus-5-5","stop_reason":"tool_use","content":[{"type":"tool_use","id":"tu1","name":"write_file","input":{"path":"api.txt","content":"from the api engine\n"}}],
				"usage":{"input_tokens":1200,"output_tokens":80,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}`)
			return
		}
		io.WriteString(w, `{"model":"claude-opus-5-5","stop_reason":"end_turn","content":[{"type":"text","text":"写好了 api.txt"}],
			"usage":{"input_tokens":300,"output_tokens":20,"cache_read_input_tokens":1200,"cache_creation_input_tokens":0}}`)
	}))
	defer srv.Close()

	origin, node := mqRepo(t, false, false)
	gitT(t, origin, "branch", "dev", "main") // new task branches start from dev
	spec := store.RunSpec{RunID: "R-9", TaskID: "T-9", Kind: "dev", Brief: "# 任务 T-9\n写 api.txt",
		Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-9"},
		Engine: store.EngineSpec{Key: engine.APIEngineKey, MaxMinutes: 5, MaxTurns: engine.DefaultAPIMaxTurns,
			API: &engine.APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: key, Model: "claude-opus-5-5"}}}
	got := node.do(context.Background(), spec, newReporter(node, spec.RunID, nil))

	if got.Outcome != "succeeded" || !got.Pushed || got.Commits == 0 || got.EngineFailure != "" {
		t.Fatalf("run: %+v", got)
	}
	if body := gitT(t, origin, "show", "cadora/T-9:api.txt"); body != "from the api engine" {
		t.Fatalf("task branch api.txt = %q", body)
	}
	if _, err := os.Stat(mark); err == nil {
		t.Fatal("a subscription CLI was started")
	}
	if got.InputTokens == 0 || got.OutputTokens == 0 || got.TokenUsage.Model != "claude-opus-5-5" {
		t.Fatalf("usage for the ledger: %+v", got.TokenUsage)
	}
	if raw, _ := json.Marshal(got); strings.Contains(string(raw), key) {
		t.Fatal("key in the run result")
	}
}

// T-217 C4: settings without a model stop the run before any request, pointing at the settings.
func TestAPIEngineIncompleteSendsNothing(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls.Add(1) }))
	defer srv.Close()
	origin, node := mqRepo(t, false, false)
	spec := store.RunSpec{RunID: "R-10", TaskID: "T-10", Kind: "dev", Brief: "# 任务 T-10",
		Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-10"},
		Engine: store.EngineSpec{Key: engine.APIEngineKey, MaxMinutes: 5,
			API: &engine.APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: "sk-ant-0123456789abcdef"}}}
	got := node.do(context.Background(), spec, newReporter(node, spec.RunID, nil))
	if got.Outcome != "failed" || !got.NoRetry || got.EngineFailure != engine.FailureConfig ||
		!strings.Contains(got.Summary, "缺 模型") || !strings.Contains(got.Summary, "设置 → 引擎 → API 引擎") {
		t.Fatalf("run: %+v", got)
	}
	if n := calls.Load(); n != 0 {
		t.Fatalf("%d requests sent with incomplete settings", n)
	}
}

// A queued spec from an older control plane may still carry API mode settings.
func TestCLIEngineIgnoresLegacyAPISettings(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	n := new(Node)
	for key, command := range map[string]string{"claude": "claude", "codex": "codex", "antigravity": "agy"} {
		if err := os.WriteFile(filepath.Join(bin, command), []byte("#!/bin/sh\nexit 0\n"), 0755); err != nil {
			t.Fatal(err)
		}
		var spec store.RunSpec
		if err := json.Unmarshal([]byte(`{"engine":{"key":"`+key+`","api":{"mode":"api","key":"legacy"}}}`), &spec); err != nil {
			t.Fatal(err)
		}
		got, ok := n.engineFor(spec)
		if !ok || got.Info().Key != key {
			t.Fatalf("%s resolved to %T, available=%v", key, got, ok)
		}
	}
}

func TestCodexRollout(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	const script = `#!/bin/sh
stamp=$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)
cat >"$CODEX_HOME/sessions/2026/12/14/rollout-date-thread.jsonl" <<END
{"type":"session_meta","payload":{"id":"$META"}}
{"timestamp":"2020-01-01T00:00:00Z","type":"turn_context","payload":{"turn_id":"old","model":"old"}}
{"timestamp":"$stamp","type":"event_msg","payload":{"type":"task_started","turn_id":"current"}}
{"timestamp":"$stamp","type":"turn_context","payload":{"turn_id":"$TURN","model":"gpt-6.3-astra"}}
END
echo '{"type":"thread.started","thread_id":"thread"}'
echo '{"type":"turn.completed","usage":{"input_tokens":1000000}}'
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0755); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ meta, turn, bot, want string }{
		{"thread", "current", "", "gpt-6.3-astra"},
		{"thread", "old", "gpt-5", "gpt-5"},
		{"another", "current", "", "codex-unknown"},
	} {
		home := t.TempDir()
		if err := os.MkdirAll(filepath.Join(home, "sessions/2026/12/14"), 0700); err != nil {
			t.Fatal(err)
		}
		node := &Node{Dir: home}
		spec := store.RunSpec{RunID: "R-1", Engine: store.EngineSpec{Model: tc.bot}}
		env := map[string]string{"CODEX_HOME": home, "META": tc.meta, "TURN": tc.turn}
		got, _, err := node.runEngine(t.Context(), engine.Codex{}, spec, home, "", env, newReporter(node, spec.RunID, nil))
		if err != nil || got.Usage.Model != tc.want || got.Usage.InputTokens != 1000000 || got.Usage.CostEstimated != (tc.want != "codex-unknown") || (tc.want == "gpt-6.3-astra" && got.Usage.CostUSD != 8) {
			t.Fatalf("%+v %v", got, err)
		}
	}
}
