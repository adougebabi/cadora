package engine

import (
	"bufio"
	"context"
	"os"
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
