package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/store"
)

// T-167, 12-13: five runs in a row ended within minutes with zero tokens because Claude could not reach
// the API, yet each was reported as "合并冲突没有解决完" — the conflict markers the engine never touched.
// Every retry and PM's diagnosis then chased the conflict. A run whose engine failed reports the engine's
// own error; the conflict files are only mentioned.
func TestConflictRunReportsEngineError(t *testing.T) {
	bin := t.TempDir()
	script := `#!/bin/sh
printf '{"type":"assistant","message":{"model":"<synthetic>","content":[{"type":"text","text":"API Error: Can'\''t reach the API server"}]}}\n'
printf '{"type":"result","subtype":"success","is_error":true,"num_turns":1,"result":"API Error: Can'\''t reach the API server — check your internet or DNS (EAI_AGAIN)","session_id":"s1","total_cost_usd":0}\n'
exit 1
`
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	origin, node := mqRepo(t, false, true) // title.txt conflicts between main and the task branch
	spec := store.RunSpec{RunID: "R-1", TaskID: "T-2", Kind: "dev", Brief: "# 任务 T-2",
		Repo:   store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-2"},
		Engine: store.EngineSpec{Key: "claude", MaxMinutes: 5}}
	got := node.do(context.Background(), spec, newReporter(node, spec.RunID, nil))

	if got.Outcome != "failed" {
		t.Fatalf("outcome: %+v", got)
	}
	if !strings.Contains(got.Summary, "EAI_AGAIN") || !strings.Contains(got.Summary, "title.txt") {
		t.Fatalf("summary should name the engine error and the conflict file: %q", got.Summary)
	}
	if strings.Contains(got.Summary, "没有解决完") {
		t.Fatalf("summary blames the conflict: %q", got.Summary)
	}
}
