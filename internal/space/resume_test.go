package space

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// fakeClaude puts a `claude` on PATH that records each call's arguments (unit-separated, one record per call)
// and answers like Claude Code: with --resume it continues that session, or — when the session is gone —
// ends at once with "No conversation found"; without it, it starts "fresh-session".
func fakeClaude(t *testing.T, resumeWorks bool) (calls func() [][]string) {
	t.Helper()
	bin := t.TempDir()
	rec := filepath.Join(t.TempDir(), "calls")
	script := `#!/bin/sh
for a in "$@"; do printf '%s\037' "$a" >> "$CALLS"; done
case " $* " in
	*" --input-format "*) IFS= read -r line; printf 'STDIN\037%s\037' "$line" >> "$CALLS" ;;
esac
printf '\036' >> "$CALLS"
session=fresh-session
while [ $# -gt 0 ]; do
	if [ "$1" = --resume ]; then session=$2; fi
	shift
done
if [ "$session" != fresh-session ] && [ "$RESUME_WORKS" != 1 ]; then
	echo "No conversation found with session ID: $session" >&2
	printf '{"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":0,"session_id":"%s","total_cost_usd":0,"errors":["No conversation found with session ID: %s"]}\n' "$session" "$session"
	exit 1
fi
printf '{"type":"assistant","message":{"content":[{"type":"text","text":"fixed it"}]}}\n'
printf '{"type":"result","subtype":"success","is_error":false,"num_turns":3,"result":"fixed","session_id":"%s","total_cost_usd":0.05}\n' "$session"
`
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("CALLS", rec)
	t.Setenv("RESUME_WORKS", map[bool]string{true: "1", false: "0"}[resumeWorks])
	return func() [][]string {
		raw, _ := os.ReadFile(rec)
		var out [][]string
		for _, line := range strings.Split(string(raw), "\x1e") {
			if line != "" {
				out = append(out, strings.Split(strings.TrimSuffix(line, "\x1f"), "\x1f"))
			}
		}
		return out
	}
}

// promptOf is the brief a call got: after -p, or (stream-json input, kept open for steering) the text of the
// first message on stdin.
func promptOf(args []string) string {
	if p := argAfter(args, "-p"); p != "" && !strings.HasPrefix(p, "--") {
		return p
	}
	var m struct {
		Message struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(argAfter(args, "STDIN")), &m) == nil && len(m.Message.Content) > 0 {
		return m.Message.Content[0].Text
	}
	return ""
}

func argAfter(args []string, flag string) string {
	for i, a := range args {
		if a == flag && i+1 < len(args) {
			return args[i+1]
		}
	}
	return ""
}

// T-9: a rework continues the previous Claude session only when it took over that session's working
// directory (the directory-reuse judgement), sending only the failure report; otherwise, or when the
// session cannot be continued, it runs a fresh session with the full brief instead of failing.
func TestReworkResumesSessionInReusedDir(t *testing.T) {
	const report = "验收没有通过，失败的检查：\n- smoke 未通过"
	const brief = "# 任务 T-1：Fix\n\n## 上一次被打回的原因\n" + report + "\n\n## 工作方式\n- commit"
	n := &Node{Dir: t.TempDir(), Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}
	work := t.TempDir()
	// R-3 took over R-1's directory (as reuseWork records it); R-4 got a new one.
	n.remember(workRecord{Dir: "R-1", Task: "T-1", Repo: "origin", Runs: []string{"R-1", "R-3"}})
	n.remember(workRecord{Dir: "R-4", Task: "T-2", Repo: "origin", Runs: []string{"R-4"}})
	spec := func(run string) store.RunSpec {
		return store.RunSpec{RunID: run, TaskID: "T-1", Kind: "dev", Brief: brief,
			Engine: store.EngineSpec{Key: "claude", SessionID: "dev-session", SessionRun: "R-1", ResumePrompt: report}}
	}
	run := func(s store.RunSpec) (engine.Result, string) {
		t.Helper()
		rep := newReporter(n, s.RunID, nil)
		res, _, err := n.runDev(context.Background(), engine.Claude{}, s, work, rep)
		if err != nil {
			t.Fatalf("%s: %v", s.RunID, err)
		}
		return res, logText(rep)
	}

	t.Run("same directory resumes with only the report", func(t *testing.T) {
		calls := fakeClaude(t, true)
		res, logs := run(spec("R-3"))
		got := calls()
		if len(got) != 1 || argAfter(got[0], "--resume") != "dev-session" || promptOf(got[0]) != report {
			t.Fatalf("want one resumed call with only the report, got %q", got)
		}
		if !res.OK || res.SessionID != "dev-session" || !strings.Contains(logs, "接着上次运行 R-1 的引擎会话 dev-session") {
			t.Fatalf("result %+v\n%s", res, logs)
		}
	})

	t.Run("session gone falls back to a fresh session", func(t *testing.T) {
		calls := fakeClaude(t, false)
		res, logs := run(spec("R-3"))
		got := calls()
		if len(got) != 2 || argAfter(got[0], "--resume") != "dev-session" ||
			argAfter(got[1], "--resume") != "" || promptOf(got[1]) != brief {
			t.Fatalf("want a failed resume then a fresh call with the full brief, got %q", got)
		}
		if !res.OK || res.SessionID != "fresh-session" || !strings.Contains(logs, "接着上次的会话失败（No conversation found") {
			t.Fatalf("result %+v\n%s", res, logs)
		}
	})

	t.Run("new directory starts fresh", func(t *testing.T) {
		calls := fakeClaude(t, true)
		s := spec("R-4") // another space, or the old directory could not be reused
		res, logs := run(s)
		got := calls()
		if len(got) != 1 || argAfter(got[0], "--resume") != "" || promptOf(got[0]) != brief {
			t.Fatalf("want one fresh call with the full brief, got %q", got)
		}
		if !res.OK || res.SessionID != "fresh-session" || !strings.Contains(logs, "开新会话") {
			t.Fatalf("result %+v\n%s", res, logs)
		}
	})
}
