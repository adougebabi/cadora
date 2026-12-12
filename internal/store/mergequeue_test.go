package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// mqSetup: the demo project with a space that runs resolve runs and the given number of slots.
func mqSetup(t *testing.T, slots int) (*store.Store, string) {
	t.Helper()
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.Hello(sp, "test", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}, Features: []string{store.FeatureResolve}}, nil); err != nil {
		t.Fatal(err)
	}
	if slots > 1 {
		if _, err := s.SetSlots(sp, slots); err != nil {
			t.Fatal(err)
		}
	}
	return s, sp
}

// toMerge develops and verifies a task (changing files), lets it merge, and returns it.
func toMerge(t *testing.T, s *store.Store, sp, title string, files ...string) *model.Task {
	t.Helper()
	task := toVerified(t, s, sp, title, files...)
	if _, err := s.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	return task
}

// toVerified develops and verifies a task (changing files); it then waits for the merge click.
func toVerified(t *testing.T, s *store.Store, sp, title string, files ...string) *model.Task {
	t.Helper()
	task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	dev := next(t, s, sp, "dev", task.ID)
	if err := s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: len(files), BranchFiles: files}); err != nil {
		t.Fatal(err)
	}
	ver := next(t, s, sp, "verify", task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	return task
}

// next takes the next run and checks it is the expected kind for the expected task.
func next(t *testing.T, s *store.Store, sp, kind, taskID string) *store.RunSpec {
	t.Helper()
	r, err := s.NextRun(sp)
	if err != nil || r == nil || r.Kind != kind || r.TaskID != taskID {
		t.Fatalf("want %s run for %s, got %v %+v", kind, taskID, err, r)
	}
	return r
}

func state(t *testing.T, s *store.Store, id string) *model.Task {
	t.Helper()
	got, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// A conflict stays in the merge queue: a cheap bot resolves it, the task is verified again and merges
// without the person clicking merge a second time, and nothing counts as a rework.
func TestConflictResolvedInMergeQueue(t *testing.T) {
	s, sp := mqSetup(t, 1)
	small := []string{"small"}
	cheap, err := s.AddBot("demo", "dev", "小活", "claude")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateBot(cheap.ID, store.BotPatch{Levels: &small}); err != nil {
		t.Fatal(err)
	}
	a := toMerge(t, s, sp, "A", "web/list.ts")
	in := next(t, s, sp, "integrate", a.ID)
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"web/list.ts"}}); err != nil {
		t.Fatal(err)
	}
	got := state(t, s, a.ID)
	if got.State != "integrating" || got.ReworkCount != 0 {
		t.Fatalf("a conflict stays in the merge queue: %+v", got)
	}
	res := next(t, s, sp, "resolve", a.ID)
	if res.Engine.Key != "claude" || !strings.Contains(res.Brief, "解决合并冲突") || !strings.Contains(res.Brief, "不要执行 git 命令") {
		t.Fatalf("resolve spec: %+v", res)
	}
	// The bot that only takes small tasks does it, not the task's own bot.
	runs, _ := s.Runs(a.ID)
	for _, r := range runs {
		if r.Kind == "resolve" && r.BotID != cheap.ID {
			t.Fatalf("resolve run bot = %+v", r)
		}
	}
	if err := s.FinishRun(sp, res.RunID, store.RunResult{Outcome: "succeeded", Summary: "两边都保留", Commits: 1, ConflictFiles: []string{"web/list.ts"}, BranchFiles: []string{"web/list.ts"}}); err != nil {
		t.Fatal(err)
	}
	ver := next(t, s, sp, "verify", a.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, a.ID); got.State != "integrating" {
		t.Fatalf("verified again it merges on its own, got %s", got.State)
	}
	in = next(t, s, sp, "integrate", a.ID)
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, a.ID); got.State != "done" || got.ReworkCount != 0 {
		t.Fatalf("after merge: %+v", got)
	}
	if ds, _ := s.Decisions("open"); len(ds) != 0 {
		t.Fatalf("nobody was asked: %+v", ds)
	}
}

// Without a bot for small tasks — or when it cannot resolve — the task's own bot does it in a dev run
// that is neither a rework nor counted towards the run cap; the result still merges on its own.
func TestConflictFallsBackToOwnBot(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt") // demo-dev-1 takes any size, so it is the resolve bot too
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
	res := next(t, s, sp, "resolve", a.ID)
	if err := s.FinishRun(sp, res.RunID, store.RunResult{Outcome: "failed", Summary: "冲突没有解决完，仍有冲突标记：a.txt"}); err != nil {
		t.Fatal(err)
	}
	got := state(t, s, a.ID)
	if got.State != "ready" || got.ReworkCount != 0 || !strings.Contains(got.LastReport, "a.txt") {
		t.Fatalf("own bot takes over: %+v", got)
	}
	dev := next(t, s, sp, "dev", a.ID)
	if !strings.Contains(dev.Brief, "冲突") {
		t.Fatalf("dev brief carries the conflict: %s", dev.Brief)
	}
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1})
	ver := next(t, s, sp, "verify", a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	next(t, s, sp, "integrate", a.ID)
}

// Two tasks conflicting on the same file repair one at a time, in the order they hit the conflict, and a
// merge that touches the file waits for the repair in progress instead of making it stale.
func TestRepairsTakeTurns(t *testing.T) {
	s, sp := mqSetup(t, 3)
	a := toVerified(t, s, sp, "A", "routes.ts")
	b := toVerified(t, s, sp, "B", "routes.ts", "b.ts")
	c := toVerified(t, s, sp, "C", "other.ts")
	s.TaskAction(a.ID, "merge")
	inA := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, inA.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"routes.ts"}})
	resA := next(t, s, sp, "resolve", a.ID)
	s.TaskAction(b.ID, "merge")
	s.TaskAction(c.ID, "merge")
	// B touches routes.ts too: its merge waits for A's repair. C does not: it merges meanwhile.
	inC := next(t, s, sp, "integrate", c.ID)
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("B must wait for A's repair, got %+v", r)
	}
	s.FinishRun(sp, inC.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "c"})
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("B still waits for A's repair, got %+v", r)
	}
	if got := state(t, s, b.ID); !strings.Contains(got.Waiting, "等 "+a.ID+" 先解决冲突") {
		t.Fatalf("B waiting = %q", got.Waiting)
	}
	s.FinishRun(sp, resA.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, ConflictFiles: []string{"routes.ts"}})
	ver := next(t, s, sp, "verify", a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	inA = next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, inA.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "a"})
	// A landed: B goes now, against a target that has A.
	next(t, s, sp, "integrate", b.ID)
}

// Between two repairs on the same files, the one that started first goes first.
func TestRepairOrder(t *testing.T) {
	sit := flow.Situation{DoneTasks: map[string]bool{}, Repairs: map[string]flow.Repair{
		"T-1": {Since: 10, Files: []string{"a.ts"}},
		"T-2": {Since: 20, Files: []string{"a.ts"}},
		"T-3": {Since: 30, Files: []string{"z.ts"}},
	}}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "resolve", TaskID: "T-1"}, sit); !ok {
		t.Fatal("the first repair goes")
	}
	if ok, why := flow.Eligible(flow.Candidate{RunKind: "resolve", TaskID: "T-2"}, sit); ok || !strings.Contains(why, "T-1") {
		t.Fatalf("the second waits for the first: %v %q", ok, why)
	}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "dev", TaskID: "T-2"}, sit); ok {
		t.Fatal("its own bot's repair waits too")
	}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "integrate", TaskID: "T-3"}, sit); !ok {
		t.Fatal("a repair on other files is not held up")
	}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "integrate", TaskID: "T-9", Files: []string{"a.ts"}}, sit); ok {
		t.Fatal("a fresh merge on the same files waits for the repairs")
	}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "dev", TaskID: "T-2"}, flow.Situation{HumanWipCap: 1, WaitingOnPerson: 5, Repairs: map[string]flow.Repair{"T-2": {Since: 1}}}); !ok {
		t.Fatal("a repair is not held up by the person's inbox")
	}
}

// A conflict that keeps coming back stops after MaxConflictRepairs rounds and asks the person; retrying
// gives the merge queue another full round.
func TestConflictCapAsksPerson(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	for i := 0; i <= store.MaxConflictRepairs; i++ {
		in := next(t, s, sp, "integrate", a.ID)
		s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
		if i == store.MaxConflictRepairs {
			break
		}
		res := next(t, s, sp, "resolve", a.ID)
		s.FinishRun(sp, res.RunID, store.RunResult{Outcome: "succeeded", Commits: 0})
	}
	got := state(t, s, a.ID)
	if got.State != "parked" || got.ReworkCount != 0 {
		t.Fatalf("at the cap: %+v", got)
	}
	ds, _ := s.Decisions("open")
	if len(ds) != 1 || ds[0].Kind != "merge_conflict_cap" {
		t.Fatalf("decisions = %+v", ds)
	}
	if _, err := s.Decide(ds[0].ID, "retry"); err != nil {
		t.Fatal(err)
	}
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
	next(t, s, sp, "resolve", a.ID)
}

// A merge that failed for another reason (the target moved during a direct push) is tried again.
func TestIntegrateFailureRetried(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	for i := 1; i <= store.MaxAttempts; i++ {
		in := next(t, s, sp, "integrate", a.ID)
		if in.Attempt != i {
			t.Fatalf("attempt %d, want %d", in.Attempt, i)
		}
		s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Summary: "推送到 main 失败"})
	}
	if got := state(t, s, a.ID); got.State != "parked" {
		t.Fatalf("after %d tries it stops: %s", store.MaxAttempts, got.State)
	}
}

// Pre-merge checks failing on the moved target go to the task's bot as a repair, not a rework.
func TestPreMergeChecksAreARepair(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Checks: []flow.CheckResult{{ID: "unit", Status: "fail", Summary: "broke"}}})
	got := state(t, s, a.ID)
	if got.State != "ready" || got.ReworkCount != 0 || !strings.Contains(got.LastReport, "unit") {
		t.Fatalf("repair: %+v", got)
	}
	dev := next(t, s, sp, "dev", a.ID)
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1})
	ver := next(t, s, sp, "verify", a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	next(t, s, sp, "integrate", a.ID)
}

// A resolve bot out of quota hands the conflict to the task's own bot; the sweep does not bring the
// resolve run back when the quota returns.
func TestResolveOutOfQuota(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
	res := next(t, s, sp, "resolve", a.ID)
	if err := s.FinishRun(sp, res.RunID, store.RunResult{Outcome: "quota", Summary: "limit"}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, a.ID); got.State != "ready" {
		t.Fatalf("own bot takes over: %s", got.State)
	}
	runs, _ := s.Runs(a.ID)
	for _, r := range runs {
		if r.Kind == "resolve" && r.State != "canceled" {
			t.Fatalf("resolve run left %s", r.State)
		}
	}
}

// Prevention: a task that would touch what another task is landing waits for that merge, so it starts
// from a target that already has the change. Waiting for the person's merge click does not hold it up.
func TestNewWorkWaitsForOverlappingMerge(t *testing.T) {
	s, sp := mqSetup(t, 2)
	s.SaveSettings("demo", []byte(`{"autoMerge":true}`))
	a, err := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	dev := next(t, s, sp, "dev", a.ID)
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, BranchFiles: []string{"web/src/routes.ts"}})
	b, err := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1", Areas: []string{"web/src/"}})
	if err != nil {
		t.Fatal(err)
	}
	c, err := s.CreateTask("demo", store.NewTask{Title: "C", Bot: "demo-dev-1", Areas: []string{"internal/"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, b.ID); !strings.Contains(got, "等 "+a.ID+" 合并后再开工") {
		t.Fatalf("B should wait for A to land: %q", got)
	}
	ver := next(t, s, sp, "verify", a.ID)
	next(t, s, sp, "dev", c.ID) // unrelated work goes on
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	in := next(t, s, sp, "integrate", a.ID)
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("B started while A was merging: %+v", r)
	}
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "a"})
	next(t, s, sp, "dev", b.ID)
}

// Without auto-merge a verified task waits for the person's click: that does not hold anybody up.
func TestNewWorkDoesNotWaitForThePerson(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toVerified(t, s, sp, "A", "docs/guide.md")
	if got := state(t, s, a.ID).State; got != "awaiting_merge" {
		t.Fatalf("A = %s", got)
	}
	d, _ := s.CreateTask("demo", store.NewTask{Title: "D", Bot: "demo-dev-1", Areas: []string{"docs/"}})
	if got := waiting(t, s, d.ID); got != "马上开始" {
		t.Fatalf("D waits on a merge only the person can start: %q", got)
	}
}
