package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAPISteerMidRun(t *testing.T) {
	var mu sync.Mutex
	var bodies []string
	steer := make(chan string, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		raw, _ := json.Marshal(body)
		mu.Lock()
		n := len(bodies)
		bodies = append(bodies, string(raw))
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if n == 0 {
			steer <- "按钮也改成灰色"
			_ = json.NewEncoder(w).Encode(map[string]any{
				"model":       "claude-test",
				"stop_reason": "end_turn",
				"content":     []map[string]any{{"type": "text", "text": "先改好了标题"}},
				"usage":       map[string]any{"input_tokens": 10, "output_tokens": 5},
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"model":       "claude-test",
			"stop_reason": "end_turn",
			"content":     []map[string]any{{"type": "text", "text": "标题和按钮都改好了"}},
			"usage":       map[string]any{"input_tokens": 20, "output_tokens": 8},
		})
	}))
	defer srv.Close()

	events := make(chan Event, 32)
	drain(events)
	eng := APIEngine{Conf: APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: "k", Model: "claude-test"}}
	res, err := eng.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "改标题", Steer: steer}, events)
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if res.Summary != "标题和按钮都改好了" {
		t.Fatalf("summary = %q", res.Summary)
	}
	if res.Usage.InputTokens != 30 || res.Usage.OutputTokens != 13 {
		t.Fatalf("usage = %+v", res.Usage)
	}
	if len(bodies) != 2 || !strings.Contains(bodies[1], "按钮也改成灰色") {
		t.Fatalf("second request missing steer: %v", bodies)
	}
}

func TestCodexSteerByResume(t *testing.T) {
	bin := t.TempDir()
	logFile := filepath.Join(bin, "calls.log")
	script := `#!/usr/bin/env python3
import json, signal, sys
prompt = sys.stdin.read()
with open(` + jsonQuote(logFile) + `, "a") as f:
    f.write(json.dumps({"args": sys.argv[1:], "prompt": prompt}) + "\n")
print(json.dumps({"type": "thread.started", "thread_id": "th-1"}), flush=True)
if "resume" in sys.argv:
    print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "已按插话完成：" + prompt}}), flush=True)
    print(json.dumps({"type": "turn.completed", "usage": {"input_tokens": 50, "output_tokens": 20}}), flush=True)
else:
    print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "first turn ready"}}), flush=True)
    signal.pause()
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	steer := make(chan string, 2)
	events := make(chan Event, 64)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	go steerWhenReady(ctx, events, steer, "按钮也改成灰色")
	res, err := Codex{}.Run(ctx, Invocation{Dir: t.TempDir(), Prompt: "改标题", Model: "gpt-5", Steer: steer}, events)
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if res.SessionID != "th-1" || !strings.Contains(res.Summary, "按钮也改成灰色") {
		t.Fatalf("res=%+v", res)
	}
	raw, _ := os.ReadFile(logFile)
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 2 || !strings.Contains(lines[1], `"resume"`) || !strings.Contains(lines[1], `"th-1"`) {
		t.Fatalf("calls: %s", raw)
	}
}

func TestAntigravitySteerByResume(t *testing.T) {
	bin := t.TempDir()
	logFile := filepath.Join(bin, "calls.log")
	script := `#!/usr/bin/env python3
import json, signal, sys
with open(` + jsonQuote(logFile) + `, "a") as f:
    f.write(json.dumps(sys.argv[1:], ensure_ascii=False) + "\n")
print(json.dumps({"event": "init", "conversation_id": "conv-1"}), flush=True)
if "--conversation" in sys.argv:
    print(json.dumps({"event": "result", "result": {"conversation_id": "conv-1", "status": "SUCCESS", "response": "done with steer", "usage": {"input_tokens": 30, "output_tokens": 12}}}), flush=True)
else:
    print(json.dumps({"event": "step_update", "state": "DONE", "text_delta": "first turn ready"}), flush=True)
    signal.pause()
`
	if err := os.WriteFile(filepath.Join(bin, "agy"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	steer := make(chan string, 2)
	events := make(chan Event, 64)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	go steerWhenReady(ctx, events, steer, "顺便加个图标")
	res, err := Antigravity{}.Run(ctx, Invocation{Dir: t.TempDir(), Prompt: "改标题", Steer: steer}, events)
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if res.SessionID != "conv-1" || res.Summary != "done with steer" {
		t.Fatalf("res=%+v", res)
	}
	raw, _ := os.ReadFile(logFile)
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 2 || !strings.Contains(lines[1], `"--conversation"`) || !strings.Contains(lines[1], `"conv-1"`) || !strings.Contains(lines[1], "顺便加个图标") {
		t.Fatalf("calls: %s", raw)
	}
}

// Both fake CLIs report a session and then block. A successful resumed turn
// proves the first process was interrupted without relying on startup timing.
func steerWhenReady(ctx context.Context, events <-chan Event, steer chan<- string, text string) {
	for {
		select {
		case <-ctx.Done():
			return
		case e := <-events:
			if e.Kind == "log" && e.Text == "first turn ready" {
				steer <- text
				return
			}
		}
	}
}

func jsonQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
