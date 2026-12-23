package engine

import (
	"bufio"
	"cadora/internal/pricing"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func parseFile(t *testing.T, name string) (Result, []Event) {
	t.Helper()
	f, err := os.Open("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	ch := make(chan Event, 100)
	p := &claudeParser{events: ch}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		p.line(sc.Text())
	}
	close(ch)
	var evs []Event
	for e := range ch {
		evs = append(evs, e)
	}
	return p.result(), evs
}

func TestClaudeStreamOK(t *testing.T) {
	res, evs := parseFile(t, "claude-ok.jsonl")
	if u := res.Usage; u.InputTokens != 21914 || u.CachedTokens != 12106 || u.CacheWriteTokens != 9806 || u.OutputTokens != 4 {
		t.Fatalf("usage = %+v", u)
	}
	if !res.OK || res.QuotaHit || res.Summary != "ok" || res.Usage.CostUSD <= 0 || res.Usage.Utilization != 0.32 {
		t.Fatalf("result = %+v", res)
	}
	if len(evs) == 0 || evs[0].Kind != "log" || evs[0].Text != "ok" {
		t.Fatalf("events = %+v", evs)
	}
}

func TestClaudeStreamQuota(t *testing.T) {
	res, evs := parseFile(t, "claude-limited.jsonl")
	if res.OK || !res.QuotaHit || res.ResetAt.Unix() != 1796903400 {
		t.Fatalf("result = %+v", res)
	}
	found := false
	for _, e := range evs {
		found = found || e.Kind == "quota"
	}
	if !found {
		t.Fatal("no quota event")
	}
}

// T-9: on `--resume` Claude reports the whole session's cost (2.1.327); the run's own cost is the rest,
// and a session it cannot find ends at once with no turns, which is a failed resume, not a failed run.
func TestClaudeResumedCostAndMissingSession(t *testing.T) {
	p := &claudeParser{resuming: true, costBefore: 0.0785}
	p.line(`{"type":"result","subtype":"success","is_error":false,"num_turns":4,"result":"done","session_id":"s1","total_cost_usd":0.1064,"usage":{"input_tokens":5,"cache_read_input_tokens":58000,"output_tokens":506}}`)
	res := p.result()
	if !res.OK || res.ResumeFailed || res.SessionCostUSD != 0.1064 || res.Usage.CostUSD < 0.0278 || res.Usage.CostUSD > 0.0280 {
		t.Fatalf("resumed result = %+v", res)
	}
	fresh := &claudeParser{}
	fresh.line(`{"type":"result","is_error":false,"num_turns":3,"result":"done","session_id":"s1","total_cost_usd":0.0785}`)
	if r := fresh.result(); r.Usage.CostUSD != 0.0785 || r.SessionCostUSD != 0.0785 {
		t.Fatalf("fresh result = %+v", r)
	}
	gone := &claudeParser{resuming: true, costBefore: 0.0785}
	gone.line(`{"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":0,"session_id":"x","total_cost_usd":0,"errors":["No conversation found with session ID: x"]}`)
	if r := gone.result(); r.OK || !r.ResumeFailed || r.Usage.CostUSD != 0 || !strings.Contains(r.Summary, "No conversation found") {
		t.Fatalf("missing session = %+v", r)
	}
}

func TestToolActivity(t *testing.T) {
	if got := toolActivity("Edit", []byte(`{"file_path":"/w/src/app.tsx"}`)); got != "改 app.tsx" {
		t.Fatal(got)
	}
}

func TestScriptEngineAndTimeoutKillsGroup(t *testing.T) {
	dir := t.TempDir()
	res, err := Script{}.Run(context.Background(), Invocation{Dir: dir, Command: `echo one; echo "$TASK_PROMPT"`, Prompt: "brief"}, nil)
	if err != nil || !res.OK || res.Summary != "brief" {
		t.Fatalf("run: %v %+v", err, res)
	}
	res, err = Script{}.Run(context.Background(), Invocation{Dir: dir, Command: "echo bad >&2; exit 3"}, nil)
	if err != nil || res.OK || !strings.Contains(res.Summary, "bad") {
		t.Fatalf("failing script: %v %+v", err, res)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	// The child sleep must die with the group, or Run would wait for it.
	_, err = Script{}.Run(ctx, Invocation{Dir: dir, Command: "sleep 30 & sleep 30"}, nil)
	if err == nil || time.Since(start) > 10*time.Second {
		t.Fatalf("timeout: err=%v after %v", err, time.Since(start))
	}
}

func TestOpenCodeParser(t *testing.T) {
	ch := make(chan Event, 20)
	p := &opencodeParser{events: ch}
	for _, l := range []string{
		`{"type":"step_start","part":{}}`,
		`{"type":"tool_use","part":{"tool":"edit","state":{"input":{"filePath":"web/a.tsx"}}}}`,
		`{"type":"text","part":{"text":"改好了标题"}}`,
		`{"type":"step_finish","part":{"cost":0.012,"tokens":{"input":1200,"output":300}}}`,
		`not json`,
	} {
		p.line(l)
	}
	close(ch)
	var acts []string
	for e := range ch {
		if e.Kind == "activity" {
			acts = append(acts, e.Text)
		}
	}
	if len(acts) != 1 || acts[0] != "改 web/a.tsx" || p.res.Usage.CostUSD != 0.012 || p.res.Usage.InputTokens != 1200 {
		t.Fatalf("acts=%v usage=%+v", acts, p.res.Usage)
	}
	q := &opencodeParser{}
	q.line(`{"type":"error","error":{"name":"APIError","data":{"message":"Rate limit exceeded, quota reached"}}}`)
	if !q.res.QuotaHit || !q.failed {
		t.Fatalf("quota not detected: %+v", q.res)
	}
}

func TestCodexWritesPrototypeAndResumesByID(t *testing.T) {
	bin, work, output := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	script := `#!/bin/sh
set -eu
test "$1" = exec
shift
case " $* " in
	*" --full-auto "*) exit 2 ;;
esac
prompt=$(cat)
case "$prompt" in
	"make prototype")
		case " $* " in
			*' sandbox_mode="danger-full-access" '*) ;;
			*) exit 3 ;;
		esac
		printf '<html></html>' > "$PROTOTYPE_DIR/index.html"
		;;
	"fix the failing check")
		case " $* " in
			*" resume dev-session - "*) ;;
			*) exit 4 ;;
		esac
		;;
	*) exit 5 ;;
esac
printf '%s\n' '{"type":"thread.started","thread_id":"dev-session"}' '{"type":"turn.completed","usage":{}}'
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	inv := Invocation{Dir: work, Prompt: "make prototype", Env: map[string]string{"PROTOTYPE_DIR": output}}
	got, err := (Codex{}).Run(context.Background(), inv, nil)
	if err != nil || !got.OK || got.SessionID != "dev-session" {
		t.Fatalf("new session: %+v %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(output, "index.html")); err != nil {
		t.Fatal(err)
	}
	inv.Prompt, inv.SessionID, inv.Env = "fix the failing check", got.SessionID, nil
	got, err = (Codex{}).Run(context.Background(), inv, nil)
	if err != nil || !got.OK || got.SessionID != inv.SessionID {
		t.Fatalf("resumed session: %+v %v", got, err)
	}
}

// cadora: T-754 C1 C2
// A Codex run that changes the repository must be able to commit in its worktree (the git directory is
// outside it) and start Chromium (Codex's network seccomp filter refuses shutdown), so it does not run in
// workspace-write; an investigation still does, with the network on and its output directory writable.
func TestCodexSandboxByRunKind(t *testing.T) {
	dev := strings.Join((Codex{}).Args(Invocation{Kind: "dev", Dir: "/w", DependencyDir: "/deps"}), " ")
	if !strings.Contains(dev, `sandbox_mode="danger-full-access"`) || strings.Contains(dev, "workspace-write") {
		t.Fatalf("dev args = %s", dev)
	}
	inv := Invocation{Kind: "investigate", Dir: "/w", ReadOnly: true, OutDir: "/out", DependencyDir: "/deps"}
	ro := strings.Join((Codex{}).Args(inv), " ")
	for _, want := range []string{`sandbox_mode="workspace-write"`, "sandbox_workspace_write.network_access=true", "--add-dir /out", "--add-dir /deps"} {
		if !strings.Contains(ro, want) {
			t.Fatalf("investigate args miss %q: %s", want, ro)
		}
	}
	if strings.Contains(ro, "danger-full-access") {
		t.Fatalf("investigate args = %s", ro)
	}
}

func TestCodexCachedTokensAcrossTurns(t *testing.T) {
	p := &codexParser{}
	p.line(`{"type":"turn.completed","usage":{"input_tokens":120,"cached_input_tokens":80,"output_tokens":5}}`)
	p.line(`{"type":"turn.completed","usage":{"input_tokens":90,"cached_input_tokens":60,"output_tokens":7}}`)
	p.line(`{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":1}}`)
	if u := p.res.Usage; u.InputTokens != 220 || u.CachedTokens != 140 || u.OutputTokens != 13 || u.CacheWriteTokens != 0 {
		t.Fatalf("usage = %+v", u)
	}
}

func TestQuotaUsesRejectedWindow(t *testing.T) {
	p := claudeParser{events: make(chan Event, 4)}
	p.line(`{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","unifiedWindows":{"five_hour":{"status":"allowed","utilization":0.99},"seven_day":{"status":"rejected","utilization":0.75,"resetsAt":1796903400}}}}`)
	p.line(`{"type":"result","is_error":true,"api_error_status":429,"result":"raw error"}`)
	q := p.res.Quota
	if q == nil || q.Raw != "raw error" || q.Window != "seven_day" || q.Remaining == nil || *q.Remaining != 25 || p.res.ResetAt.Unix() != 1796903400 {
		t.Fatalf("%+v", q)
	}
}

func TestClaudeReadOnlyArgs(t *testing.T) {
	args := Claude{}.Args(Invocation{Prompt: "p", ReadOnly: true, OutDir: "/runs/r1/investigation"})
	joined := strings.Join(args, " ")
	if strings.Contains(joined, "bypassPermissions") || !strings.Contains(joined, "--permission-mode dontAsk") {
		t.Fatalf("read-only must not bypass permissions: %v", args)
	}
	if !strings.Contains(joined, "Edit(//runs/r1/investigation/**)") || !strings.Contains(joined, "Bash(docker logs *)") {
		t.Fatalf("allow-list: %v", args)
	}
	if dev := strings.Join(Claude{}.Args(Invocation{Prompt: "p"}), " "); !strings.Contains(dev, "bypassPermissions") {
		t.Fatalf("dev runs keep bypassPermissions: %s", dev)
	}
}

func TestCodexDisconnectedIsNotQuota(t *testing.T) {
	p := codexParser{}
	p.line(`{"type":"error","message":"Reconnecting 1/5, try again later"}`)
	p.line(`{"type":"turn.failed","error":{"message":"ETIMEDOUT while fetching quota, request 14291"}}`)
	if p.res.QuotaHit || !strings.Contains(p.res.Summary, "ETIMEDOUT") {
		t.Fatalf("%+v", p.res)
	}
}

func TestCodexRunModel(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(`#!/bin/sh
printf '%s\n' "$EVENT"
`), 0755); err != nil {
		t.Fatal(err)
	}
	const plain = `{"type":"turn.completed","usage":{"input_tokens":1000000}}`
	for _, tc := range []struct{ name, bot, config, event, want string }{
		{"reported", "override", "", `{"type":"turn.completed","model":"gpt-5.3-codex","usage":{"input_tokens":1000000}}`, "gpt-5.3-codex"},
		{"usage", "", "", `{"type":"turn.completed","usage":{"model":"gpt-5","input_tokens":1000000}}`, "gpt-5"},
		{"override", "gpt-5", "model='other'", plain, "gpt-5"},
		{"default", "", "model='gpt-5' # default\n[profiles.other]\nmodel='other'", plain, "gpt-5"},
		{"profile", "", "profile='selected'\nmodel='other'\n[profiles.selected]\nmodel='gpt-5'", plain, "gpt-5"},
		{"missing", " ", "", plain, "codex-unknown"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			if tc.config != "" {
				if err := os.WriteFile(filepath.Join(home, "config.toml"), []byte(tc.config), 0600); err != nil {
					t.Fatal(err)
				}
			}
			events := make(chan Event, 10)
			got, err := (Codex{}).Run(t.Context(), Invocation{Model: tc.bot, Env: map[string]string{"CODEX_HOME": home, "EVENT": tc.event}}, events)
			close(events)
			if err != nil || got.Usage.Model != tc.want || got.Usage.InputTokens != 1000000 {
				t.Fatalf("%+v %v", got, err)
			}
			if tc.want == "codex-unknown" {
				for e := range events {
					if e.Kind == "log" && strings.Contains(e.Text, "无法读取 config.toml") && strings.Contains(e.Text, tc.want) {
						return
					}
				}
				t.Fatal("missing model diagnostic")
			}
			if cost, ok := pricing.Calculate(got.Usage.Model, got.Usage.InputTokens, 0, 0, 0); !ok || cost <= 0 {
				t.Fatalf("unpriced: %v", got.Usage)
			}
		})
	}
}
