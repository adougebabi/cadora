package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeAgy puts an `agy` on PATH that prints a stream (and optionally stderr) and exits with code.
func fakeAgy(t *testing.T, stream, stderr string, code int) {
	t.Helper()
	bin := t.TempDir()
	data := filepath.Join(bin, "out.jsonl")
	os.WriteFile(data, []byte(stream), 0o644)
	script := "#!/bin/sh\n" +
		"printf '%s\\n' \"$@\" > " + filepath.Join(bin, "args") + "\n" +
		"cat " + data + "\n" +
		"printf '%s' " + shellQuote(stderr) + " >&2\n" +
		"exit " + string(rune('0'+code)) + "\n"
	os.WriteFile(filepath.Join(bin, "agy"), []byte(script), 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func runAgy(t *testing.T, inv Invocation) (Result, []Event, error) {
	t.Helper()
	ch := make(chan Event, 100)
	inv.Dir = t.TempDir()
	res, err := Antigravity{}.Run(context.Background(), inv, ch)
	close(ch)
	var evs []Event
	for e := range ch {
		evs = append(evs, e)
	}
	return res, evs, err
}

func TestAntigravityRun(t *testing.T) {
	stream, _ := os.ReadFile("testdata/agy-ok.jsonl")
	fakeAgy(t, string(stream), "", 0)
	if !(Antigravity{}).Available() {
		t.Fatal("agy on PATH but not available")
	}
	res, evs, err := runAgy(t, Invocation{Prompt: "fix the header", Model: "gemini-3.8-flash-high"})
	if err != nil || !res.OK || res.QuotaHit || res.Summary != "Fixed the header." || res.SessionID != "c3b66b04-872b-4fbe-a3a4-058a026ef20a" {
		t.Fatalf("result = %+v err = %v", res, err)
	}
	if res.Usage.InputTokens != 1200 || res.Usage.OutputTokens != 340 {
		t.Fatalf("usage = %+v", res.Usage)
	}
	var logs []string
	for _, e := range evs {
		if e.Kind == "log" {
			logs = append(logs, e.Text)
		}
	}
	want := []string{"Looking at the header first.", "→ 读 app.tsx", "→ 运行 pnpm build", "  失败：exit status 1", "→ 改 header.tsx"}
	if strings.Join(logs, "|") != strings.Join(want, "|") {
		t.Fatalf("logs = %q", logs)
	}
	args, _ := os.ReadFile(filepath.Join(filepath.Dir(firstPath("agy")), "args"))
	for _, a := range []string{"-p", "fix the header", "--output-format", "stream-json", "--dangerously-skip-permissions", "--model", "gemini-3.8-flash-high"} {
		if !strings.Contains("\n"+string(args), "\n"+a+"\n") {
			t.Fatalf("args lack %q: %q", a, args)
		}
	}
}

func TestAntigravityFailures(t *testing.T) {
	// The model reports an error status.
	fakeAgy(t, `{"event":"result","result":{"conversation_id":"x","status":"ERROR","error":{"type":"API","message":"RESOURCE_EXHAUSTED: quota exceeded"}}}`, "", 1)
	res, _, err := runAgy(t, Invocation{Prompt: "p"})
	if err != nil || res.OK || !res.QuotaHit {
		t.Fatalf("quota: %+v %v", res, err)
	}
	fakeAgy(t, `{"event":"result","result":{"conversation_id":"x","status":"ERROR","error":"unknown model nope"}}`, "", 1)
	res, _, err = runAgy(t, Invocation{Prompt: "p"})
	if err != nil || res.OK || res.QuotaHit || !strings.Contains(res.Summary, "unknown model") {
		t.Fatalf("error status: %+v %v", res, err)
	}
	// Not signed in on this machine: a clear error, not a hang.
	fakeAgy(t, "", "Error: authentication required", 1)
	_, _, err = runAgy(t, Invocation{Prompt: "p"})
	if err == nil || !strings.Contains(err.Error(), "sign in") {
		t.Fatalf("auth: %v", err)
	}
	// Rate limited before any result.
	fakeAgy(t, "", "429 Too Many Requests: rate limit exceeded", 1)
	res, _, err = runAgy(t, Invocation{Prompt: "p"})
	if err != nil || !res.QuotaHit {
		t.Fatalf("rate limit: %+v %v", res, err)
	}
}

func firstPath(bin string) string {
	for _, d := range filepath.SplitList(os.Getenv("PATH")) {
		if _, err := os.Stat(filepath.Join(d, bin)); err == nil {
			return filepath.Join(d, bin)
		}
	}
	return ""
}
