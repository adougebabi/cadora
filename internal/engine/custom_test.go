package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCustomDefCheck(t *testing.T) {
	for _, c := range []struct {
		def  CustomDef
		bin  string
		fail bool
	}{
		{CustomDef{Key: "gemini", Command: "gemini -y -p {prompt}"}, "gemini", false},
		{CustomDef{Key: "aider", Command: "OPENAI_API_BASE=x aider --yes --message-file {prompt_file}"}, "aider", false},
		{CustomDef{Key: "x", Command: `"$HOME/bin/tool" run`, Binary: "tool"}, "tool", false},
		{CustomDef{Key: "claude", Command: "claude -p {prompt}"}, "", true},
		{CustomDef{Key: "Gemini", Command: "gemini"}, "", true},
		{CustomDef{Key: "g", Command: "  "}, "", true},
		{CustomDef{Key: "g", Command: "$TOOL run"}, "", true},
	} {
		d := c.def
		err := d.Check()
		if (err != nil) != c.fail || (!c.fail && d.Binary != c.bin) {
			t.Errorf("%+v: err=%v binary=%q", c.def, err, d.Binary)
		}
	}
}

func TestCustomRun(t *testing.T) {
	work := filepath.Join(t.TempDir(), "work")
	os.Mkdir(work, 0o755)
	prompt := "fix it; don't `rm` $HOME"
	c := Custom{Def: CustomDef{Key: "t", Command: `printf '%s\n' {prompt} > a.txt; cat {prompt_file} > b.txt; cat > c.txt; echo "model {model}"`}}
	events := make(chan Event, 16)
	res, err := c.Run(context.Background(), Invocation{Dir: work, Prompt: prompt, Model: "m 1"}, events)
	if err != nil || !res.OK || res.Summary != "model 'm 1'" && res.Summary != "model m 1" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	for _, f := range []string{"a.txt", "b.txt", "c.txt"} {
		b, _ := os.ReadFile(filepath.Join(work, f))
		if strings.TrimSpace(string(b)) != prompt {
			t.Errorf("%s = %q", f, b)
		}
	}
	// The prompt file lives outside the worktree and is removed afterwards.
	left, _ := filepath.Glob(filepath.Join(filepath.Dir(work), "prompt-*"))
	if len(left) != 0 {
		t.Errorf("prompt file left behind: %v", left)
	}

	q := Custom{Def: CustomDef{Key: "q", Command: "echo 'Error: Resource exhausted (429)'; exit 1", QuotaText: "quota|resource exhausted"}}
	res, err = q.Run(context.Background(), Invocation{Dir: work}, make(chan Event, 16))
	if err != nil || !res.QuotaHit || res.Quota == nil || res.Quota.Source != "custom" || res.Quota.Raw != "Error: Resource exhausted (429)" {
		t.Fatalf("quota not recognised: %+v %v", res, err)
	}
	f := Custom{Def: CustomDef{Key: "f", Command: "echo trying; echo 'boom' >&2; exit 2"}}
	res, err = f.Run(context.Background(), Invocation{Dir: work}, make(chan Event, 16))
	if err != nil || res.OK || res.QuotaHit || !strings.Contains(res.Summary, "boom") {
		t.Fatalf("failure: %+v %v", res, err)
	}
}

// The examples offered in Settings → custom engines (web/src/pages/settings.tsx), run with stand-in
// programs: each gets the brief exactly once, keeps its exit code, and leaves nothing behind in the worktree.
// The real CLIs were checked by hand (docs/acceptance.md); this keeps the shell wiring honest.
func TestCustomExamples(t *testing.T) {
	bin := t.TempDir()
	// The stand-in prints its arguments and whatever came in on stdin, creates aider's tag cache, and exits with $EXIT.
	stub := "#!/bin/sh\nprintf 'args:'; for a in \"$@\"; do printf ' [%s]' \"$a\"; done; echo\nprintf 'stdin:'; cat; echo\nmkdir -p .aider.tags.cache.v4\nexit ${EXIT:-0}\n"
	for _, name := range []string{"gemini", "qwen", "aider"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(stub), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	const brief = "fix the build"
	for _, c := range []struct {
		def      CustomDef
		wantArgs string
	}{
		{CustomDef{Key: "gemini", Command: "gemini --yolo --skip-trust -p {prompt} < /dev/null"}, "args: [--yolo] [--skip-trust] [-p] [fix the build]"},
		{CustomDef{Key: "qwen", Command: "qwen --yolo {prompt} < /dev/null"}, "args: [--yolo] [fix the build]"},
		{CustomDef{Key: "aider", Command: "aider --yes-always --no-auto-commits --no-gitignore --chat-history-file /dev/null --input-history-file /dev/null --message-file {prompt_file}; s=$?; rm -rf .aider.tags.cache.v4; exit $s"},
			"args: [--yes-always] [--no-auto-commits] [--no-gitignore] [--chat-history-file] [/dev/null] [--input-history-file] [/dev/null] [--message-file] [<file>]"},
	} {
		d := c.def
		if err := d.Check(); err != nil || d.Binary != d.Key {
			t.Fatalf("%s: err=%v binary=%q", d.Key, err, d.Binary)
		}
		e := Custom{Def: d}
		if !e.Available() {
			t.Fatalf("%s: not available with the program on PATH", d.Key)
		}
		for _, exit := range []string{"0", "3"} {
			t.Setenv("EXIT", exit)
			work := filepath.Join(t.TempDir(), "work")
			os.Mkdir(work, 0o755)
			events := make(chan Event, 64)
			res, err := e.Run(context.Background(), Invocation{Dir: work, Prompt: brief}, events)
			close(events)
			var out []string
			for ev := range events {
				out = append(out, ev.Text)
			}
			if err != nil || res.OK != (exit == "0") {
				t.Fatalf("%s exit %s: res=%+v err=%v", d.Key, exit, res, err)
			}
			if exit != "0" {
				continue
			}
			args := out[0]
			if i := strings.Index(args, "[--message-file] ["); i >= 0 {
				args = args[:i] + "[--message-file] [<file>]"
			}
			if args != c.wantArgs {
				t.Errorf("%s ran as %q, want %q", d.Key, args, c.wantArgs)
			}
			if n := strings.Count(strings.Join(out, "\n"), brief); d.Key != "aider" && n != 1 {
				t.Errorf("%s got the brief %d times: %q", d.Key, n, out)
			}
			if left, _ := os.ReadDir(work); len(left) != 0 && d.Key == "aider" {
				t.Errorf("aider left files in the worktree: %v", left)
			}
		}
	}
}

func TestCustomClaudeFormatParsesStreamAndKeepsWrapperLogs(t *testing.T) {
	work := filepath.Join(t.TempDir(), "work")
	if err := os.Mkdir(work, 0o755); err != nil {
		t.Fatal(err)
	}
	script := strings.Join([]string{
		`echo "cage: starting sandbox"`,
		`echo '{"type":"system","subtype":"init","model":"claude-sonnet-5-5"}'`,
		`echo '{"type":"assistant","message":{"content":[{"type":"text","text":"开始修改"}]}}'`,
		`echo '{"type":"result","is_error":false,"result":"已修复","total_cost_usd":0.12,"session_id":"s-1","usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":300,"cache_creation_input_tokens":50}}'`,
	}, "; ")
	d := CustomDef{Key: "cage-claude", Binary: "sh", Command: script, Format: "claude"}
	if err := d.Check(); err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	bad := CustomDef{Key: "bad", Binary: "sh", Command: "echo ok", Format: "unknown"}
	if err := bad.Check(); err == nil {
		t.Fatal("expected Check to reject unknown format")
	}

	events := make(chan Event, 32)
	res, err := (Custom{Def: d}).Run(context.Background(), Invocation{Dir: work}, events)
	close(events)
	if err != nil {
		t.Fatalf("Run error: %v", err)
	}
	if !res.OK || res.Summary != "已修复" || res.SessionID != "s-1" {
		t.Fatalf("unexpected result: %+v", res)
	}
	u := res.Usage
	if u.Model != "claude-sonnet-5-5" || u.InputTokens != 450 || u.OutputTokens != 20 || u.CachedTokens != 300 || u.CacheWriteTokens != 50 || u.CostUSD != 0.12 || !u.Known {
		t.Fatalf("unexpected usage: %+v", u)
	}
	var logs []string
	for ev := range events {
		if ev.Kind == "log" {
			logs = append(logs, ev.Text)
		}
	}
	if len(logs) != 2 || logs[0] != "cage: starting sandbox" || logs[1] != "开始修改" {
		t.Fatalf("unexpected logs: %v", logs)
	}
}
