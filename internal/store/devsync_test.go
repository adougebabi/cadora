package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/store"
)

// syncSetup: the merge queue setup, with a space that also runs syncs.
func syncSetup(t *testing.T) (*store.Store, string) {
	t.Helper()
	s, sp := mqSetup(t, 4)
	reply, err := s.Hello(sp, "test", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}, Features: []string{store.FeatureResolve, store.FeatureSync}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(reply.Targets) != 1 || reply.Targets[0].ProjectID != "demo" || reply.Targets[0].Target == "" {
		t.Fatalf("hello names the target branch to watch: %+v", reply.Targets)
	}
	// The first head seen is only remembered.
	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "base000"}); err != nil {
		t.Fatal(err)
	}
	return s, sp
}

func pmSaid(t *testing.T, s *store.Store, part string) int {
	t.Helper()
	msgs, _ := s.Messages("group:demo")
	n := 0
	for _, m := range msgs {
		if text, _ := m.Body["text"].(string); strings.Contains(text, part) {
			n++
		}
	}
	return n
}

// syncRuns takes the sync runs of the given tasks, in whatever order they come.
func syncRuns(t *testing.T, s *store.Store, sp string, ids ...string) map[string]*store.RunSpec {
	t.Helper()
	out := map[string]*store.RunSpec{}
	for range ids {
		r, err := s.NextRun(sp)
		if err != nil || r == nil || r.Kind != "sync" {
			t.Fatalf("want a sync run, got %v %+v", err, r)
		}
		out[r.TaskID] = r
	}
	for _, id := range ids {
		if out[id] == nil {
			t.Fatalf("no sync run for %s: %+v", id, out)
		}
	}
	return out
}

func noRun(t *testing.T, s *store.Store, sp string) {
	t.Helper()
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatalf("want no run, got %v %+v", err, r)
	}
}

// C1, C3: a push from outside the flow syncs each waiting task once; the same head never again.
func TestOutsidePushSyncsWaitingTasksOnce(t *testing.T) {
	s, sp := syncSetup(t)
	a := toVerified(t, s, sp, "A", "web/a.ts")
	b := toVerified(t, s, sp, "B", "web/b.ts")
	noRun(t, s, sp)

	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "out1111"}); err != nil {
		t.Fatal(err)
	}
	if pmSaid(t, s, "任务流程外推送") != 1 {
		t.Fatal("PM says the push was noticed, once")
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	alert := msgs[len(msgs)-1]
	payload, _ := alert.Body["anomaly"].(map[string]any)
	if alert.Author != "pm" || alert.Body["level"] != "abnormal" || payload["base"] != "base000" || payload["head"] != "out1111" {
		t.Fatalf("outside push alert = %+v", alert)
	}
	if summary, _ := payload["summary"].(string); !strings.Contains(summary, a.ID) || !strings.Contains(summary, b.ID) {
		t.Fatalf("affected tasks in alert = %q", summary)
	}
	for _, id := range []string{a.ID, b.ID} {
		if got := state(t, s, id); got.State != "verifying" {
			t.Fatalf("%s syncs: %s", id, got.State)
		}
	}
	// Reported again (by this or another space): nothing more.
	for range 3 {
		if err := s.ReportTargetHeads(sp, map[string]string{"demo": "out1111"}); err != nil {
			t.Fatal(err)
		}
	}
	runs := syncRuns(t, s, sp, a.ID, b.ID)
	syncA, syncB := runs[a.ID], runs[b.ID]
	noRun(t, s, sp)
	if pmSaid(t, s, "任务流程外推送") != 1 {
		t.Fatal("the same commits trigger one sync only")
	}

	// A was behind: merged, pushed, checked again, back to the person's merge click.
	if err := s.FinishRun(sp, syncA.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true, BranchFiles: []string{"web/a.ts"}}); err != nil {
		t.Fatal(err)
	}
	ver := next(t, s, sp, "verify", a.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, a.ID); got.State != "awaiting_merge" || got.ReworkCount != 0 {
		t.Fatalf("verified again it waits for the merge: %+v", got)
	}
	// B had it already: straight back.
	if err := s.FinishRun(sp, syncB.RunID, store.RunResult{Outcome: "succeeded"}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, b.ID); got.State != "awaiting_merge" {
		t.Fatalf("up to date already: %s", got.State)
	}
	noRun(t, s, sp)

	// The flow's own merge is no push from outside.
	if _, err := s.TaskAction(a.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	in := next(t, s, sp, "integrate", a.ID)
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "flow2222"}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "flow2222"}); err != nil {
		t.Fatal(err)
	}
	// A report taken before the merge and arriving late is not new either.
	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "out1111"}); err != nil {
		t.Fatal(err)
	}
	noRun(t, s, sp)
	if got := state(t, s, b.ID); got.State != "awaiting_merge" {
		t.Fatalf("no sync for the flow's own merge: %s", got.State)
	}

	// The next push from outside syncs B again.
	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "out3333"}); err != nil {
		t.Fatal(err)
	}
	next(t, s, sp, "sync", b.ID)
}

// C2: a conflict, or checks failing after the sync, go back to the task's own dev bot — no retry in place.
func TestOutsidePushSyncHandsBackToDev(t *testing.T) {
	s, sp := syncSetup(t)
	a := toVerified(t, s, sp, "A", "web/a.ts")
	b := toVerified(t, s, sp, "B", "web/b.ts")
	if err := s.ReportTargetHeads(sp, map[string]string{"demo": "out1111"}); err != nil {
		t.Fatal(err)
	}
	runs := syncRuns(t, s, sp, a.ID, b.ID)
	syncA, syncB := runs[a.ID], runs[b.ID]

	if err := s.FinishRun(sp, syncA.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"web/a.ts"}}); err != nil {
		t.Fatal(err)
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var files []any
	for _, message := range msgs {
		alert, _ := message.Body["anomaly"].(map[string]any)
		if alert["head"] == "out1111" {
			conflicts, _ := alert["conflicts"].(map[string]any)
			files, _ = conflicts[a.ID].([]any)
		}
	}
	if len(files) != 1 || files[0] != "web/a.ts" {
		t.Fatalf("conflicts in original push alert = %v", files)
	}
	got := state(t, s, a.ID)
	if got.State != "ready" || got.ReworkCount != 0 || !strings.Contains(got.LastReport, "web/a.ts") {
		t.Fatalf("a conflict goes back to dev with the files: %+v", got)
	}
	dev := next(t, s, sp, "dev", a.ID)
	devRuns, _ := s.Runs(a.ID)
	for _, r := range devRuns {
		if r.Kind == "dev" && r.ID == dev.RunID && r.BotID != a.BotID {
			t.Fatalf("the task's own bot takes it: %+v", r)
		}
	}
	if pmSaid(t, s, "交回给你处理") != 1 {
		t.Fatal("PM hands it back in the chat")
	}

	if err := s.FinishRun(sp, syncB.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
		t.Fatal(err)
	}
	ver := next(t, s, sp, "verify", b.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "unit", Status: "fail", Summary: "1 failed"}}}); err != nil {
		t.Fatal(err)
	}
	got = state(t, s, b.ID)
	if got.State != "ready" || got.ReworkCount != 0 {
		t.Fatalf("failing checks after the sync go back to dev, not counted as rework: %+v", got)
	}
	if pmSaid(t, s, "交回给你处理") != 2 {
		t.Fatal("PM hands B back too")
	}
	// Each went back once; nothing is retried in place.
	if r, _ := s.NextRun(sp); r == nil || r.Kind != "dev" || r.TaskID != b.ID {
		t.Fatalf("B's dev run next: %+v", r)
	}
	noRun(t, s, sp)
}

func TestHotfixSharesMergeLock(t *testing.T) {
	s, sp := mqSetup(t, 4)
	p, err := s.SetTargetBranch("demo", "dev")
	if err != nil {
		t.Fatal(err)
	}
	task := toMerge(t, s, sp, "pending", "a.txt")
	h := store.Hotfix{ProjectID: p.ID, Repo: p.Repo, Main: strings.Repeat("a", 40)}
	lease, err := s.Hotfix(sp, h)
	if err != nil || lease == 0 {
		t.Fatalf("claim: %d %v", lease, err)
	}
	if dup, err := s.Hotfix(sp, h); err != nil || dup != 0 {
		t.Fatalf("duplicate claim: %d %v", dup, err)
	}
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatalf("task started during hotfix: %+v %v", r, err)
	}
	h.Lease, h.Outcome, h.Detail = lease, "failed", "push rejected"
	if _, err := s.Hotfix(sp, h); err != nil {
		t.Fatal(err)
	}
	next(t, s, sp, "integrate", task.ID)
	h.Lease, h.Outcome, h.Main = 0, "", strings.Repeat("b", 40)
	if got, err := s.Hotfix(sp, h); err != nil || got != 0 {
		t.Fatalf("hotfix started during task merge: %d %v", got, err)
	}
}
