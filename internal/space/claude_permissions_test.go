package space

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// cadora: T-663 C1
func TestClaudeEnginePlanRunsBash(t *testing.T) {
	// Set CADORA_REAL_CLAUDE=1 on a Cage space with a signed-in claude on PATH.
	if os.Getenv("CADORA_REAL_CLAUDE") != "1" {
		bin := t.TempDir()
		const fakeClaude = `#!/usr/bin/env python3
import json, subprocess, sys

args = sys.argv[1:]
tools = args[args.index("--allowedTools") + 1].split(",")
mode = args[args.index("--permission-mode") + 1]
json.loads(sys.stdin.readline())
if mode != "dontAsk" or "Bash" not in tools:
    print(json.dumps({"type": "result", "is_error": True, "result": "Bash permission denied"}))
else:
    command = "pwd -P"
    print(json.dumps({"type": "assistant", "message": {"content": [
        {"type": "tool_use", "name": "Bash", "input": {"command": command}}
    ]}}))
    output = subprocess.check_output(["bash", "-c", command], text=True).strip()
    print(json.dumps({"type": "result", "is_error": False, "result": output}))
`
		if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(fakeClaude), 0o700); err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	}

	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	work, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	n := &Node{Dir: t.TempDir()}
	spec := store.RunSpec{RunID: "R-claude-bash", Kind: "plan",
		Engine: store.EngineSpec{Key: "claude", ReadOnly: true, MaxTurns: 4}}
	rep := newReporter(n, spec.RunID, nil)
	const prompt = "Use the Bash tool to run exactly pwd -P. Return only its stdout, as plain text."
	got, _, err := n.runEngine(ctx, engine.Claude{}, spec, work, prompt, map[string]string{investigationDirEnv: t.TempDir()}, rep)
	if err != nil || !got.OK || strings.TrimSpace(got.Summary) != work {
		t.Fatalf("Claude Bash did not return %q: summary=%q ok=%v err=%v", work, got.Summary, got.OK, err)
	}
	if !slices.ContainsFunc(rep.buf, func(e store.RunEvent) bool {
		return e.Kind == "activity" && e.Text == "运行 pwd -P"
	}) {
		t.Fatalf("missing Bash tool activity: %+v", rep.buf)
	}
}
