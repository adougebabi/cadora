package engine

import (
	"bufio"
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
			*" --add-dir $PROTOTYPE_DIR "*) ;;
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
