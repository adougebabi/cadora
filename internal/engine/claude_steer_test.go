package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// fakeSteerClaude behaves like Claude Code with stream-json input (checked on 2.1.327): it reads the brief,
// folds whatever else arrives during its turn into the same answer, prints one result, and then waits for
// its input to close before it exits.
const fakeSteerClaude = `#!/usr/bin/env python3
import json, queue, sys, threading, time
q = queue.Queue()
def read():
    for line in sys.stdin:
        q.put(json.loads(line)["message"]["content"][0]["text"])
    q.put(None)
threading.Thread(target=read, daemon=True).start()
import os
open("cwd.txt", "w").write(os.getcwd())
texts = [q.get()]
print(json.dumps({"type": "system", "subtype": "init", "session_id": "s1"}), flush=True)
end = time.time() + 0.8
while time.time() < end:
    try:
        t = q.get(timeout=0.05)
    except queue.Empty:
        continue
    if t is None:
        break
    texts.append(t)
answer = " | ".join(texts)
print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": answer}]}}), flush=True)
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": answer, "session_id": "s1", "total_cost_usd": 0.01, "usage": {}}), flush=True)
while q.get() is not None:
    pass
`

func fakeClaudeOnPath(t *testing.T) {
	t.Helper()
	settle := SteerSettle
	t.Cleanup(func() { SteerSettle = settle })
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(fakeSteerClaude), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func drain(events chan Event) {
	go func() {
		for range events {
		}
	}()
}

// A steer sent while the bot works lands in the same turn, and the run ends after the settle wait.
func TestClaudeTakesSteerMidRun(t *testing.T) {
	fakeClaudeOnPath(t)
	SteerSettle = 300 * time.Millisecond
	steer := make(chan string, 4)
	events := make(chan Event, 64)
	drain(events)
	go func() { time.Sleep(200 * time.Millisecond); steer <- "按钮也改成灰色" }()
	start := time.Now()
	dir := t.TempDir()
	res, err := Claude{}.Run(context.Background(), Invocation{Dir: dir, Prompt: "改标题", Steer: steer}, events)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "cwd.txt")); err != nil {
		t.Fatalf("not run in its working directory: %v", err)
	}
	if !strings.Contains(res.Summary, "改标题") || !strings.Contains(res.Summary, steerPrefix+"按钮也改成灰色") {
		t.Fatalf("summary: %q", res.Summary)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("took %v: input not closed after the turn", d)
	}
}

// Nothing to add: the input closes at the result and the run ends at once.
func TestClaudeSteerableEndsAtResult(t *testing.T) {
	fakeClaudeOnPath(t)
	SteerSettle = 10 * time.Second // would hang the test if it were waited for
	events := make(chan Event, 64)
	drain(events)
	start := time.Now()
	res, err := Claude{}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "改标题", Steer: make(chan string)}, events)
	if err != nil || res.Summary != "改标题" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("took %v", d)
	}
}

// An engine that waits for its whole input before it starts does not hang: the input is closed after
// SteerStartTimeout and the run goes on without steering.
func TestClaudeSteerableDoesNotHangOnEOFReader(t *testing.T) {
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte("#!/bin/sh\ncat > /dev/null\necho '{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"ok\"}'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	prev := SteerStartTimeout
	SteerStartTimeout = 300 * time.Millisecond
	t.Cleanup(func() { SteerStartTimeout = prev })
	events := make(chan Event, 16)
	drain(events)
	start := time.Now()
	res, err := Claude{}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "x", Steer: make(chan string)}, events)
	if err != nil || res.Summary != "ok" || time.Since(start) > 5*time.Second {
		t.Fatalf("res=%+v err=%v after %v", res, err, time.Since(start))
	}
}
