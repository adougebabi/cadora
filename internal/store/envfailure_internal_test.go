package store

import (
	"strings"
	"testing"

	"cadora/internal/flow"
)

func TestEnvFailureOf(t *testing.T) {
	failed := func(s string) RunResult { return RunResult{Outcome: "failed", Summary: s} }
	for _, tc := range []struct {
		kind, outcome string
		r             RunResult
		env           bool
	}{
		{"dev", "failed", failed("c1 未通过：sh: 1: go: not found"), true},
		{"dev", "failed", failed("准备工作区失败：git worktree: exit status 255: fatal: cannot force update the branch 'cadora/T-2'"), true},
		{"dev", "failed", failed("write /home/x/work: no space left on device"), true},
		{"dev", "failed", failed("fork/exec /tmp/go-build123/b001/x.test: permission denied"), true},
		{"dev", "failed", failed("TestFoo failed: expected 2, got 3"), false},
		{"dev", "failed", failed("GET /api/space/usage 返回 404 Not Found"), false},
		{"dev", "failed", failed("/bin/sh: pnpm: not found"), true},
		{"dev", "failed", failed("bash: line 1: pnpm: command not found"), true},
		{"dev", "failed", failed("截图失败：没有 Chromium"), true},
		{"dev", "failed", failed("GET /api/x 404: Not Found"), false},
		{"dev", "failed", failed("store: task T-1: not found"), false},
		{"dev", "failed", failed("项目没有 Chromium 相关改动"), false},
		{"dev", "succeeded", RunResult{Outcome: "succeeded", Summary: "sh: 1: go: not found"}, false},
		{"verify", "succeeded", RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
			{ID: "c1", Status: "fail", Summary: "sh: 1: go: not found"},
			{ID: "ai-C6", Status: "fail", Summary: "截图失败：Chromium 缺失，无法生成证据"},
			{ID: "c2", Status: "pass"},
		}}, true},
		{"verify", "succeeded", RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
			{ID: "c1", Status: "fail", Summary: "sh: 1: go: not found"},
			{ID: "go-test", Status: "fail", Summary: "FAIL TestX"},
		}}, false},
	} {
		if got := envFailureOf(tc.kind, tc.outcome, tc.r) != ""; got != tc.env {
			t.Errorf("%s %+v: env=%v, want %v", tc.kind, tc.r, got, tc.env)
		}
	}
}

// A space's environment check that starts failing on something it cannot fix is told in PM chat once; when
// it is fine again, PM says so.
func TestEnvCheckNotice(t *testing.T) {
	s, _, sp, _ := patrolSetup(t, true, 0)
	ok := []CheckItem{{Key: "read", OK: true}, {Key: "browser", OK: true}, {Key: "host", OK: true}}
	bad := []CheckItem{{Key: "read", OK: true}, {Key: "browser", Detail: "截图失败：libnss3.so: cannot open shared object file"}, {Key: "host", OK: true}}
	pmLines := func() []string {
		ms, err := s.Messages("pm:demo")
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, m := range ms {
			if text, _ := m.Body["text"].(string); m.Author == "pm" && strings.Contains(text, "环境") || strings.Contains(text, "截图浏览器") {
				out = append(out, text)
			}
		}
		return out
	}
	for _, step := range [][]CheckItem{ok, bad, bad} {
		if err := s.SaveCheck(sp, "demo", step, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	lines := pmLines()
	if len(lines) != 1 || !strings.Contains(lines[0], "截图浏览器") || !strings.Contains(lines[0], "重新检测") {
		t.Fatalf("one notice for the broken browser: %q", lines)
	}
	if err := s.SaveCheck(sp, "demo", ok, nil, nil); err != nil {
		t.Fatal(err)
	}
	lines = pmLines()
	if len(lines) != 2 || !strings.Contains(lines[1], "好了") {
		t.Fatalf("recovery said once: %q", lines)
	}
}

// A dev run that failed on the environment is retried later by the same bot without counting, and the space
// is asked to check its environment again; after EnvRetries it fails the normal way.
func TestEnvFailureRetriesWithoutCounting(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	if err := s.SaveCheck(sp, "demo", []CheckItem{{Key: "read", OK: true}}, nil, nil); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < EnvRetries; i++ {
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.TaskID != ids[0] {
			t.Fatalf("attempt %d: %v %+v", i, err, run)
		}
		if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "failed", Summary: "sh: 1: pnpm: not found"}); err != nil {
			t.Fatal(err)
		}
		var state, envFail string
		s.db.QueryRow("SELECT state, COALESCE(json_extract(result,'$.envFailure'),'') FROM runs WHERE id=?", run.RunID).Scan(&state, &envFail)
		if state != "transient" || !strings.Contains(envFail, "pnpm") {
			t.Fatalf("attempt %d run: %s %q", i, state, envFail)
		}
		var stale int
		s.db.QueryRow("SELECT stale FROM project_checks WHERE project_id='demo' AND space_id=?", sp).Scan(&stale)
		if stale != 1 {
			t.Fatal("the space is asked to check its environment again")
		}
		task, _ := s.Task(ids[0])
		if task.State != "ready" || task.ReworkCount != 0 {
			t.Fatalf("not a failure: %s rework=%d", task.State, task.ReworkCount)
		}
		if again, _ := s.NextRun(sp); again != nil {
			t.Fatalf("waits for the recheck: %+v", again)
		}
		*now = now.Add(EnvRetryDelay)
		s.SaveCheck(sp, "demo", []CheckItem{{Key: "read", OK: true}}, nil, nil)
	}
	run, _ := s.NextRun(sp)
	if run == nil {
		t.Fatal("third attempt")
	}
	s.FinishRun(sp, run.RunID, RunResult{Outcome: "failed", Summary: "sh: 1: pnpm: not found"})
	var state string
	s.db.QueryRow("SELECT state FROM runs WHERE id=?", run.RunID).Scan(&state)
	if state == "transient" {
		t.Fatal("after EnvRetries it fails the normal way")
	}
}
