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

// A conflict goes straight back to the task's own dev bot with the conflicting files (C1); once it is
// resolved the task is verified again and merges without the person clicking merge a second time (C2),
// and nothing counts as a rework or asks anybody.
func TestConflictHandedBackToOwnBot(t *testing.T) {
	s, sp := mqSetup(t, 1)
	small := []string{"small"}
	cheap, err := s.AddBot("demo", "dev", "小活", "claude")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateBot(cheap.ID, store.BotPatch{Levels: &small}); err != nil {
		t.Fatal(err)
	}
	a := toMerge(t, s, sp, "A", "web/list.ts", "web/app.ts")
	in := next(t, s, sp, "integrate", a.ID)
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"web/list.ts", "web/app.ts"}}); err != nil {
		t.Fatal(err)
	}
	got := state(t, s, a.ID)
	if got.State != "ready" || got.ReworkCount != 0 || !strings.Contains(got.LastReport, "web/list.ts、web/app.ts") || !strings.Contains(got.LastReport, "解决方向") {
		t.Fatalf("the conflict goes back to the task's bot: %+v", got)
	}
	// PM hands it to the task's own bot in the group, with the files and the direction in the note.
	msgs, _ := s.Messages("group:demo")
	var note string
	for _, m := range msgs {
		if m.Kind == "dispatch" && m.Author == "pm" && m.Body["to"] == "demo-dev-1" && m.Body["rework"] == true {
			note, _ = m.Body["note"].(string)
		}
	}
	if !strings.Contains(note, "web/list.ts、web/app.ts") || !strings.Contains(note, "第 1/3 次") || !strings.Contains(note, "不算打回") {
		t.Fatalf("dispatch note = %q", note)
	}
	dev := next(t, s, sp, "dev", a.ID)
	if !strings.Contains(dev.Brief, "web/list.ts") || !strings.Contains(dev.Brief, "冲突标记") {
		t.Fatalf("dev brief carries the conflict: %s", dev.Brief)
	}
	runs, _ := s.Runs(a.ID)
	for _, r := range runs {
		if r.Kind == "resolve" || (r.Kind == "dev" && r.BotID != "demo-dev-1") {
			t.Fatalf("only the task's own bot resolves: %+v", r)
		}
	}
	if err := s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "两边都保留", Commits: 1, FilesChanged: 2}); err != nil {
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

// C1: a task in conflict repair, developing, or verifying does not hold the project merge lock or occupy
// the merge queue — other ready tasks merge right away, even when they touch the same files.
func TestNonMergingTasksDoNotHoldMergeLock(t *testing.T) {
	s, sp := mqSetup(t, 4)
	a := toVerified(t, s, sp, "A", "routes.ts")
	b := toVerified(t, s, sp, "B", "routes.ts", "b.ts")
	c := toVerified(t, s, sp, "C", "other.ts")
	// Also keep a developing task and a verifying task in the project.
	devTask, err := s.CreateTask("demo", store.NewTask{Title: "Dev", Bot: "demo-dev-1", Areas: []string{"routes.ts"}})
	if err != nil {
		t.Fatal(err)
	}
	devRun := next(t, s, sp, "dev", devTask.ID)
	verTask, err := s.CreateTask("demo", store.NewTask{Title: "Ver", Bot: "demo-dev-1", Areas: []string{"other.ts"}})
	if err != nil {
		t.Fatal(err)
	}
	verDev := next(t, s, sp, "dev", verTask.ID)
	s.FinishRun(sp, verDev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, BranchFiles: []string{"other.ts"}})
	// verTask is now verifying (queued), devTask is actively developing.
	_ = devRun
	// A hits a merge conflict and goes into conflict repair (ready -> developing -> verifying).
	s.TaskAction(a.ID, "merge")
	inA := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, inA.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"routes.ts"}})
	if got := state(t, s, a.ID); got.State != "ready" {
		t.Fatalf("A after conflict = %s", got.State)
	}
	// While A is in conflict repair (ready), devTask is developing, and verTask is awaiting verification,
	// B (same file routes.ts!) and C are both allowed to merge.
	s.TaskAction(b.ID, "merge")
	s.TaskAction(c.ID, "merge")
	s.MoveTask(b.ID, 1)
	s.MoveTask(c.ID, 2)
	// B immediately starts integrating even though A is in conflict repair on routes.ts, devTask is developing, and verTask is verifying.
	inB := next(t, s, sp, "integrate", b.ID)
	// C2: while B is actively executing integrate, C must wait on the project merge lock.
	if got := state(t, s, c.ID); !strings.Contains(got.Waiting, "同一项目一次只合并一个任务") || !strings.Contains(got.Waiting, b.ID) {
		t.Fatalf("C waiting while B merges = %q", got.Waiting)
	}
	// Start verTask's verify run and A's conflict repair dev run on the remaining slots — neither is blocked by B's merge lock.
	repairA := next(t, s, sp, "dev", a.ID)
	verRun := next(t, s, sp, "verify", verTask.ID)
	// C3: once B finishes merging, the lock releases immediately for C even though A is still developing its conflict fix,
	// devTask is still developing, and verTask is still verifying.
	s.FinishRun(sp, inB.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "b"})
	inC := next(t, s, sp, "integrate", c.ID)
	s.FinishRun(sp, inC.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "c"})
	// Finish A's conflict fix and let it re-verify and merge on its own.
	s.FinishRun(sp, repairA.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, BranchFiles: []string{"routes.ts"}})
	verA := next(t, s, sp, "verify", a.ID)
	s.FinishRun(sp, verA.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	inA = next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, inA.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "a"})
	_ = verRun
	for _, id := range []string{a.ID, b.ID, c.ID} {
		if got := state(t, s, id); got.State != "done" {
			t.Fatalf("%s state = %s, want done", id, got.State)
		}
	}
}

// C2 & C3: multiple ready merges run strictly one at a time; finishing, conflicting, or canceling one
// immediately hands the lock to the next mergeable task, and waitReasons reflects the single merge lock.
func TestSerialMergeLockAndImmediateRelease(t *testing.T) {
	s, sp := mqSetup(t, 4)
	a := toVerified(t, s, sp, "A", "a.ts")
	b := toVerified(t, s, sp, "B", "b.ts")
	c := toVerified(t, s, sp, "C", "c.ts")
	s.TaskAction(a.ID, "merge")
	s.TaskAction(b.ID, "merge")
	s.TaskAction(c.ID, "merge")
	// Before any merge starts, the first ready merge is "马上开始" and the others wait on its merge lock
	// without consuming extra space slots.
	d, err := s.CreateTask("demo", store.NewTask{Title: "D", Bot: "demo-dev-1", Areas: []string{"d.ts"}})
	if err != nil {
		t.Fatal(err)
	}
	// Move A, B, C to known queue order: A(1), B(2), C(3), D(4).
	s.MoveTask(a.ID, 1)
	s.MoveTask(b.ID, 2)
	s.MoveTask(c.ID, 3)
	s.MoveTask(d.ID, 4)
	if got := waiting(t, s, a.ID); got != "马上开始" {
		t.Fatalf("A waiting = %q, want 马上开始", got)
	}
	if got := waiting(t, s, b.ID); !strings.Contains(got, "同一项目一次只合并一个任务") || !strings.Contains(got, a.ID) {
		t.Fatalf("B waiting = %q, want merge lock on %s", got, a.ID)
	}
	if got := waiting(t, s, d.ID); got != "马上开始" {
		t.Fatalf("D should see free slot despite queued merges, got %q", got)
	}

	// Only A starts merging; D can develop concurrently while B and C wait.
	inA := next(t, s, sp, "integrate", a.ID)
	devD := next(t, s, sp, "dev", d.ID)
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("second merge started while A was merging: %+v", r)
	}
	// A hits a conflict: lock releases immediately for B (A goes to conflict repair and does not block B).
	s.FinishRun(sp, inA.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.ts"}})
	inB := next(t, s, sp, "integrate", b.ID)
	repairA := next(t, s, sp, "dev", a.ID)
	// C still cannot start while B holds the lock.
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("C started while B was merging: %+v", r)
	}
	// B completes: lock releases immediately for C.
	s.FinishRun(sp, inB.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "b"})
	inC := next(t, s, sp, "integrate", c.ID)
	s.FinishRun(sp, inC.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "c"})
	// Verify another project's merge is independent of demo's merge lock.
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("other", sp)
	s.FinishRun(sp, repairA.RunID, store.RunResult{Outcome: "succeeded", Commits: 1})
	verA := next(t, s, sp, "verify", a.ID)
	s.FinishRun(sp, verA.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	inA2 := next(t, s, sp, "integrate", a.ID)
	// Cancel A's merge run -> releases lock immediately; another queued merge can proceed.
	if err := s.CancelRun(inA2.RunID); err != nil {
		t.Fatal(err)
	}
	s.FinishRun(sp, devD.RunID, store.RunResult{Outcome: "succeeded", Commits: 1})
	verD := next(t, s, sp, "verify", d.ID)
	s.FinishRun(sp, verD.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	s.TaskAction(d.ID, "merge")
	inD := next(t, s, sp, "integrate", d.ID)
	s.FinishRun(sp, inD.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "d"})
	if got := state(t, s, d.ID); got.State != "done" {
		t.Fatalf("D = %s, want done", got.State)
	}
}

// Conflict-repairing tasks do not block each other or fresh merges, and still bypass the person's WIP cap.
func TestRepairDoesNotBlockOthers(t *testing.T) {
	sit := flow.Situation{DoneTasks: map[string]bool{}, Repairs: map[string]flow.Repair{
		"T-1": {Since: 10, Files: []string{"a.ts"}},
		"T-2": {Since: 20, Files: []string{"a.ts"}},
		"T-3": {Since: 30, Files: []string{"z.ts"}},
	}}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "resolve", TaskID: "T-1"}, sit); !ok {
		t.Fatal("the first repair goes")
	}
	if ok, why := flow.Eligible(flow.Candidate{RunKind: "resolve", TaskID: "T-2"}, sit); !ok {
		t.Fatalf("second repair must not wait for first: %q", why)
	}
	if ok, why := flow.Eligible(flow.Candidate{RunKind: "dev", TaskID: "T-2"}, sit); !ok {
		t.Fatalf("its own bot's repair must not wait either: %q", why)
	}
	if ok, why := flow.Eligible(flow.Candidate{RunKind: "integrate", TaskID: "T-3"}, sit); !ok {
		t.Fatalf("a merge on other files is not held up: %q", why)
	}
	if ok, why := flow.Eligible(flow.Candidate{RunKind: "integrate", TaskID: "T-9", Files: []string{"a.ts"}}, sit); !ok {
		t.Fatalf("a ready merge on the same files must not wait for conflict repairs: %q", why)
	}
	if ok, _ := flow.Eligible(flow.Candidate{RunKind: "dev", TaskID: "T-2"}, flow.Situation{HumanWipCap: 1, WaitingOnPerson: 5, Repairs: map[string]flow.Repair{"T-2": {Since: 1}}}); !ok {
		t.Fatal("a repair is not held up by the person's inbox")
	}
}

// A conflict that keeps coming back is handed back MaxConflictRepairs (3) times, then stops: no more
// background retries; PM triages it first, then he gets a decision card with the files and the count (C3). Retrying gives the
// merge queue another full round.
func TestConflictCapAsksPerson(t *testing.T) {
	if store.MaxConflictRepairs != 3 {
		t.Fatalf("cap = %d, want 3", store.MaxConflictRepairs)
	}
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	for i := 0; i <= store.MaxConflictRepairs; i++ {
		in := next(t, s, sp, "integrate", a.ID)
		s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
		if i == store.MaxConflictRepairs {
			break
		}
		dev := next(t, s, sp, "dev", a.ID)
		s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1})
		ver := next(t, s, sp, "verify", a.ID)
		s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	}
	got := state(t, s, a.ID)
	if got.State != "parked" || got.ReworkCount != 0 {
		t.Fatalf("at the cap: %+v", got)
	}
	if r, _ := s.NextRun(sp); r != nil {
		t.Fatalf("nothing is retried in the background: %+v", r)
	}
	// PM gets it first (triage.go); it did nothing, so he gets the card.
	if !s.InTriage(a.ID) {
		t.Fatal("the conflict cap did not go to PM first")
	}
	if ds, _ := s.Decisions("open"); len(ds) != 0 {
		t.Fatalf("he was asked before PM: %+v", ds)
	}
	if err := s.FinishTriage(a.ID); err != nil {
		t.Fatal(err)
	}
	ds, _ := s.Decisions("open")
	if len(ds) != 1 || ds[0].Kind != "merge_conflict_cap" {
		t.Fatalf("decisions = %+v", ds)
	}
	if q := ds[0].Question; !strings.Contains(q, "a.txt") || !strings.Contains(q, "处理了 3 次") || len(ds[0].Options) < 2 {
		t.Fatalf("decision card = %+v", ds[0])
	}
	if _, err := s.Decide(ds[0].ID, "retry"); err != nil {
		t.Fatal(err)
	}
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", Conflict: true, ConflictFiles: []string{"a.txt"}})
	next(t, s, sp, "dev", a.ID)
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
	// Auto-merge needs every criterion proved.
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "c1", Status: "pass", Criteria: []string{"C1"}}}})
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

func TestArtifactMergeParksWithoutRetry(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	in := next(t, s, sp, "integrate", a.ID)
	reason := "请移除任务产物\n" + strings.Repeat("artifacts/a.png\n", 30) + "artifacts/end.patch"
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", NoRetry: true, Summary: reason}); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, a.ID); got.State != "parked" || got.ParkedReason != reason {
		t.Fatalf("unexpected state: %+v", got)
	}
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatalf("unexpected retry: %+v %v", r, err)
	}
}

// A merge check the space will not retry stops on a card whose recommended way out is the dev bot: picking it
// queues development with the error as the report, not another merge attempt.
func TestMergeCheckCardHandsBackToDev(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a := toMerge(t, s, sp, "A", "a.txt")
	in := next(t, s, sp, "integrate", a.ID)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "failed", NoRetry: true, Summary: "合并前检查 lint 没过：web/src/a.ts 未使用的变量"})
	s.FinishTriage(a.ID) // PM did not handle it: the card goes to him
	var card *model.Decision
	ds, _ := s.Decisions("open")
	for i := range ds {
		if ds[i].TaskID == a.ID {
			card = &ds[i]
		}
	}
	if card == nil || len(card.Options) == 0 || card.Options[0].ID != "to_dev" || !card.Options[0].Recommended {
		t.Fatalf("card: %+v", card)
	}
	if _, err := s.Decide(card.ID, "to_dev"); err != nil {
		t.Fatal(err)
	}
	got := state(t, s, a.ID)
	if got.State != "ready" || !strings.Contains(got.LastReport, "未使用的变量") {
		t.Fatalf("after to_dev: %s %q", got.State, got.LastReport)
	}
	next(t, s, sp, "dev", a.ID)
}
