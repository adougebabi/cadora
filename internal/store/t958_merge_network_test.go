package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/store"
)

const mergeCut = "准备合并失败：拉取 origin 失败：git fetch: exit status 128: "

func mergeNetSetup(t *testing.T) (*store.Store, *clock, string) {
	t.Helper()
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	return s, c, sp
}

func finishMerge(t *testing.T, s *store.Store, sp, runID string, r store.RunResult) {
	t.Helper()
	if err := s.FinishRun(sp, runID, r); err != nil {
		t.Fatal(err)
	}
}

func runState(t *testing.T, s *store.Store, task, run string) string {
	t.Helper()
	runs, err := s.Runs(task)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range runs {
		if r.ID == run {
			return r.State
		}
	}
	t.Fatalf("run %s not found", run)
	return ""
}

// T-958 C1: a connection cut while preparing waits, then retries with the same attempt.
func TestMergeNetworkRetriesLater(t *testing.T) {
	for name, msg := range map[string]string{
		"early EOF":        "error: RPC failed; curl 56 GnuTLS recv error (-110)\nfetch-pack: unexpected disconnect while reading sideband packet\nfatal: early EOF",
		"only early EOF":   "fatal: early EOF",
		"GnuTLS":           "fatal: unable to access: GnuTLS recv error (-54): Error in the pull function.",
		"TLS":              "fatal: unable to access: The TLS connection was non-properly terminated.",
		"HTTP/2":           "error: HTTP/2 stream 5 was not closed cleanly: CANCEL (err 8)",
		"killed with EOF":  "signal: killed: fatal: early EOF",
		"DNS":              "fatal: unable to access: Could not resolve host: github.com",
		"past the summary": strings.Repeat("remote: Counting objects\n", 40) + "fatal: early EOF",
	} {
		t.Run(name, func(t *testing.T) {
			s, c, sp := mergeNetSetup(t)
			a := toMerge(t, s, sp, "A")
			in := next(t, s, sp, "integrate", a.ID)
			finishMerge(t, s, sp, in.RunID, store.RunResult{Outcome: "failed", Summary: mergeCut + msg})
			if got := runState(t, s, a.ID, in.RunID); got != "transient" {
				t.Fatalf("run state = %s", got)
			}
			got := state(t, s, a.ID)
			if got.State != "integrating" || !strings.Contains(got.Waiting, "连不上 GitHub") || strings.Contains(got.Waiting, "bot") {
				t.Fatalf("state = %s, waiting = %q", got.State, got.Waiting)
			}
			c.add(30*time.Second - time.Millisecond)
			if err := s.Sweep(); err != nil {
				t.Fatal(err)
			}
			if r, err := s.NextRun(sp); err != nil || r != nil {
				t.Fatalf("dispatched before retryAt: %+v %v", r, err)
			}
			if got := state(t, s, a.ID); got.State != "integrating" {
				t.Fatalf("state while waiting = %s", got.State)
			}
			c.add(time.Millisecond)
			again := next(t, s, sp, "integrate", a.ID)
			if again.Attempt != in.Attempt {
				t.Fatalf("attempt = %d, want %d", again.Attempt, in.Attempt)
			}
			finishMerge(t, s, sp, again.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"})
			if got := state(t, s, a.ID); got.State != "done" {
				t.Fatalf("state = %s", got.State)
			}
		})
	}
}

// Network waits leave all three ordinary merge attempts available.
func TestMergeNetworkKeepsAttempts(t *testing.T) {
	s, c, sp := mergeNetSetup(t)
	a := toMerge(t, s, sp, "A")
	in := next(t, s, sp, "integrate", a.ID)
	finishMerge(t, s, sp, in.RunID, store.RunResult{Outcome: "failed", Summary: mergeCut + "fatal: early EOF"})
	c.add(30 * time.Second)
	for attempt := 1; attempt <= store.MaxAttempts; attempt++ {
		in = next(t, s, sp, "integrate", a.ID)
		if in.Attempt != attempt {
			t.Fatalf("attempt = %d, want %d", in.Attempt, attempt)
		}
		finishMerge(t, s, sp, in.RunID, store.RunResult{Outcome: "failed", Summary: "推送到 main 失败：rejected"})
	}
	if got := state(t, s, a.ID); got.State != "parked" || !strings.Contains(got.ParkedReason, "合并没有完成") || strings.Contains(got.ParkedReason, "GitHub") {
		t.Fatalf("%s %q", got.State, got.ParkedReason)
	}
}

// T-958 C2: a merge waiting for the network does not hold the merge lock or slot.
func TestMergeNetworkWaitLetsOthersMerge(t *testing.T) {
	s, c, sp := mergeNetSetup(t)
	a := toVerified(t, s, sp, "A", "a.go")
	b := toVerified(t, s, sp, "B", "b.go")
	if _, err := s.TaskAction(a.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	in := next(t, s, sp, "integrate", a.ID)
	finishMerge(t, s, sp, in.RunID, store.RunResult{Outcome: "failed", Summary: mergeCut + "fatal: early EOF"})
	// B joins the queue behind A's retry: it may only go first because A waits.
	c.add(time.Second)
	if _, err := s.TaskAction(b.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	other := next(t, s, sp, "integrate", b.ID)
	finishMerge(t, s, sp, other.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"})
	if got := state(t, s, b.ID); got.State != "done" {
		t.Fatalf("B = %s", got.State)
	}
	c.add(30 * time.Second)
	next(t, s, sp, "integrate", a.ID)
}

// T-958 C3: repeated network failures stop the task and name the cause; a manual retry starts over.
func TestMergeNetworkStops(t *testing.T) {
	s, c, sp := mergeNetSetup(t)
	a := toMerge(t, s, sp, "A")
	for i := 0; i <= store.MaxAttempts; i++ {
		in := next(t, s, sp, "integrate", a.ID)
		finishMerge(t, s, sp, in.RunID, store.RunResult{Outcome: "failed", Summary: mergeCut + "fatal: early EOF"})
		if i < store.MaxAttempts {
			if got := state(t, s, a.ID); got.State != "integrating" {
				t.Fatalf("failure %d: %s", i+1, got.State)
			}
			c.add(30 * time.Second << i)
		}
	}
	if got := state(t, s, a.ID); got.State != "parked" || !strings.Contains(got.ParkedReason, "连不上 GitHub") {
		t.Fatalf("%s %q", got.State, got.ParkedReason)
	}
	if err := s.FinishTriage(a.ID); err != nil {
		t.Fatal(err)
	}
	ds, err := s.Decisions("open")
	if err != nil || len(ds) != 1 || ds[0].TaskID != a.ID || ds[0].Kind != "merge_network" {
		t.Fatalf("decisions = %+v %v", ds, err)
	}
	msgs, _ := s.Messages("group:demo")
	said := false
	for _, m := range msgs {
		text, _ := m.Body["text"].(string)
		said = said || strings.Contains(text, "连不上 GitHub，是网络问题")
	}
	if !said {
		t.Fatal("the card does not name the network")
	}
	if _, err := s.TaskAction(a.ID, "retry"); err != nil {
		t.Fatal(err)
	}
	if in := next(t, s, sp, "integrate", a.ID); in.Attempt != 1 {
		t.Fatalf("attempt after retry = %d", in.Attempt)
	}
}

// T-958 C4 (holds on the base too): every other failure keeps its handling, even with network words in it.
func TestMergeOtherFailuresUnchanged(t *testing.T) {
	for name, tc := range map[string]struct {
		r       store.RunResult
		state   string
		kind    string
		attempt int
	}{
		"conflict":    {store.RunResult{Conflict: true, ConflictFiles: []string{"a.go"}, Summary: "同步最新的 main 时有冲突"}, "ready", "dev", 1},
		"checks":      {store.RunResult{Checks: []flow.CheckResult{{ID: "unit", Status: "fail", Summary: "early EOF"}}, Summary: "检查没过：early EOF"}, "ready", "dev", 1},
		"no branch":   {store.RunResult{NoBranch: true, Summary: "准备合并失败：任务分支 x 不存在（开发还没推送过）: no task branch"}, "ready", "dev", 1},
		"push":        {store.RunResult{Summary: "推送到 main 失败（可能刚有别的提交，重试即可）：RPC failed; early EOF"}, "integrating", "integrate", 2},
		"killed only": {store.RunResult{Summary: mergeCut + "signal: killed"}, "integrating", "integrate", 2},
	} {
		t.Run(name, func(t *testing.T) {
			s, _, sp := mergeNetSetup(t)
			a := toMerge(t, s, sp, "A")
			in := next(t, s, sp, "integrate", a.ID)
			tc.r.Outcome = "failed"
			finishMerge(t, s, sp, in.RunID, tc.r)
			if got := runState(t, s, a.ID, in.RunID); got != "failed" {
				t.Fatalf("run state = %s", got)
			}
			if got := state(t, s, a.ID); got.State != tc.state {
				t.Fatalf("state = %s, want %s", got.State, tc.state)
			}
			if r := next(t, s, sp, tc.kind, a.ID); r.Attempt != tc.attempt {
				t.Fatalf("attempt = %d, want %d", r.Attempt, tc.attempt)
			}
		})
	}
}
