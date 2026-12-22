package store_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// planSetup: the demo project on My VPS (no plan-draft) and a plan bot bound to "planner" (plan-draft).
func planSetup(t *testing.T) (s *store.Store, c *clock, vps, planner string) {
	t.Helper()
	s, c, vps, _ = spaceSetup(t)
	s.AssignSpace("demo", vps)
	bot, err := s.AddBot("demo", "plan", "方案", "claude")
	if err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	planner, _, err = s.JoinSpace(code, "planner", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", planner)
	claude := "claude"
	if _, err := s.UpdateBot(bot.ID, store.BotPatch{Engine: &claude, EngineSpace: &planner}); err != nil {
		t.Fatal(err)
	}
	return s, c, vps, planner
}

// T-674 C1: a plan run no space with plan-draft can take says so on the run, instead of "马上开始" while
// every space passes it over in silence.
func TestPlanWaitsForPlanDraftSpace(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	if _, err := s.AddBot("demo", "plan", "方案", "claude"); err != nil {
		t.Fatal(err)
	}
	plan, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏", Brief: "x", Reason: "要加表", By: "pm"})
	if err != nil {
		t.Fatal(err)
	}
	if r, err := s.NextRun(vps); err != nil || r != nil {
		t.Fatalf("an older space took the plan: %+v %v", r, err)
	}
	if got := waiting(t, s, plan.ID); !strings.Contains(got, store.FeaturePlan) || got == "马上开始" {
		t.Fatalf("waiting = %q, want the missing plan-draft named", got)
	}
}

// T-674 C2: a plan run that could start but is not taken is reported once after UnclaimedAfter, even while
// other work of the project keeps starting; once a space that can take it asks, it is dispatched as usual.
func TestUnclaimedPlanReportedOnceWhileOtherWorkStarts(t *testing.T) {
	s, c, vps, planner := planSetup(t)
	if _, err := s.SetSlots(vps, 3); err != nil {
		t.Fatal(err)
	}
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Areas: []string{"a"}})
	if r, _ := s.NextRun(vps); r == nil || r.TaskID != a.ID {
		t.Fatalf("A not started: %+v", r)
	}
	plan, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏", Brief: "x", Reason: "要加表", By: "pm"})
	if err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, plan.ID); got != "马上开始" {
		t.Fatalf("plan not ready: %q", got)
	}
	// My VPS keeps asking and passes the plan over; another space outside the project asks too.
	code, _ := s.CreateInvite()
	other, _, _ := s.JoinSpace(code, "other", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if r, _ := s.NextRun(vps); r != nil {
		t.Fatalf("My VPS took something: %+v", r)
	}
	s.WatchUnclaimed()
	c.add(8 * time.Minute)
	// Other work of the project starts meanwhile.
	b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1", Areas: []string{"b"}})
	if r, _ := s.NextRun(vps); r == nil || r.TaskID != b.ID {
		t.Fatalf("B not started: %+v", r)
	}
	s.NextRun(other)
	s.WatchUnclaimed()
	c.add(8 * time.Minute)
	s.NextRun(other)
	s.WatchUnclaimed()
	c.add(5 * time.Minute)
	s.WatchUnclaimed()
	got := unclaimedLines(t, s, plan.ID)
	if len(got) != 1 || !strings.Contains(got[0], "方案") || !strings.Contains(got[0], "My VPS") || !strings.Contains(got[0], store.FeaturePlan) {
		t.Fatalf("want one report naming My VPS's reason, got %v", got)
	}
	d, err := s.DiagnoseDispatch("demo")
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Unclaimed) != 1 || d.Unclaimed[0].Kind != "plan" || d.Unclaimed[0].SkipAt == 0 || len(d.Unclaimed[0].Skips) != 2 {
		t.Fatalf("diagnosis unclaimed = %+v", d.Unclaimed)
	}

	// The planner asks: the plan goes out as usual, and nothing more is said about it.
	if r, err := s.NextRun(planner); err != nil || r == nil || r.TaskID != plan.ID || r.Kind != "plan" {
		t.Fatalf("plan not dispatched: %+v %v", r, err)
	}
	c.add(20 * time.Minute)
	s.WatchUnclaimed()
	if got := unclaimedLines(t, s, plan.ID); len(got) != 1 {
		t.Fatalf("reported again: %v", got)
	}
	if d, _ := s.DiagnoseDispatch("demo"); len(d.Unclaimed) != 0 {
		t.Fatalf("still unclaimed: %+v", d.Unclaimed)
	}
}

func dispatchReadStage(t *testing.T, err error) string {
	t.Helper()
	var se *store.Error
	if !errors.As(err, &se) || se.Status != 503 || se.Code != "DISPATCH_READ" {
		t.Fatalf("want a retryable 503 DISPATCH_READ, got %v", err)
	}
	return se.Stage
}

// T-674 C3: an iteration over the candidates cut short by the database is a retryable failure naming the
// stage, not an empty answer; with nothing queued the answer is still empty (204).
func TestNextRunCandidateIterationFailure(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	if r, err := s.NextRun(vps); err != nil || r != nil {
		t.Fatalf("empty queue: %+v %v", r, err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	// A run whose result is not JSON makes the candidate query fail while it is being read.
	if err := store.ExecForTest(s, "UPDATE runs SET result='{broken' WHERE task_id=?", task.ID); err != nil {
		t.Fatal(err)
	}
	r, err := s.NextRun(vps)
	if r != nil {
		t.Fatalf("handed out %+v", r)
	}
	if stage := dispatchReadStage(t, err); stage != "遍历候选运行" && stage != "查询候选运行" {
		t.Fatalf("stage = %q", stage)
	}
	if !strings.Contains(err.Error(), "派工读取失败") {
		t.Fatalf("error = %v", err)
	}
	// Fixed: dispatched as usual.
	store.ExecForTest(s, "UPDATE runs SET result='' WHERE task_id=?", task.ID)
	if r, err := s.NextRun(vps); err != nil || r == nil || r.TaskID != task.ID {
		t.Fatalf("after repair: %+v %v", r, err)
	}
}

// T-674 C3: a failed read of whether the space may take the run is a retryable failure, not "not assigned".
func TestNextRunEligibilityReadFailure(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	if err := store.ExecForTest(s, "ALTER TABLE space_assignments RENAME TO space_assignments_gone"); err != nil {
		t.Fatal(err)
	}
	r, err := s.NextRun(vps)
	if r != nil {
		t.Fatalf("handed out %+v", r)
	}
	if stage := dispatchReadStage(t, err); stage != "读取空间分配" {
		t.Fatalf("stage = %q", stage)
	}
}

// T-678 C2: once a revision-10 space updates and says hello as revision 11 with plan-draft, it takes the
// plan, and the plan no longer waits for plan-draft.
func TestPlanTakenAfterSpaceUpdatesToPlanDraft(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	if _, err := s.AddBot("demo", "plan", "方案", "claude"); err != nil {
		t.Fatal(err)
	}
	old := store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}, Revision: 10, AutoUpdate: true,
		Features: []string{store.FeatureAutoUpdate, store.FeatureDesignCode, "plan"}}
	if _, err := s.Hello(vps, "v1", old, nil); err != nil {
		t.Fatal(err)
	}
	plan, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏", Brief: "x", Reason: "要加表", By: "pm"})
	if err != nil {
		t.Fatal(err)
	}
	if r, _ := s.NextRun(vps); r != nil {
		t.Fatalf("revision-10 space took the plan: %+v", r)
	}
	if got := waiting(t, s, plan.ID); !strings.Contains(got, store.FeaturePlan) {
		t.Fatalf("waiting = %q, want the missing plan-draft named", got)
	}

	updated := old
	updated.Revision = store.SpaceRevision
	updated.Features = append(append([]string{}, old.Features...), store.FeaturePlan)
	if _, err := s.Hello(vps, "v2", updated, nil); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, plan.ID); strings.Contains(got, store.FeaturePlan) {
		t.Fatalf("waiting = %q after the update, still names plan-draft", got)
	}
	if r, err := s.NextRun(vps); err != nil || r == nil || r.TaskID != plan.ID || r.Kind != "plan" {
		t.Fatalf("updated space did not take the plan: %+v %v", r, err)
	}
}
