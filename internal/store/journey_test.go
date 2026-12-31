package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// journeySpace is a demo project whose space can walk journeys, with an agent as its verify bot.
func journeySpace(t *testing.T) (*store.Store, string) {
	t.Helper()
	s, _, _, _ := spaceSetup(t)
	code, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := s.JoinSpace(code, "walker", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"},
		Features: []string{store.FeatureInvestigate, store.FeatureJourney}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	return s, sp
}

// land takes the next dev task through development, verification and merge.
func land(t *testing.T, s *store.Store, sp string) string {
	t.Helper()
	dev, err := s.NextRun(sp)
	if err != nil || dev == nil || dev.Kind != "dev" {
		t.Fatalf("dev: %v %+v", err, dev)
	}
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc" + dev.TaskID[2:]})
	ver, _ := s.NextRun(sp)
	if ver == nil || ver.Kind != "verify" {
		t.Fatalf("verify: %+v", ver)
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}}})
	if _, err := s.TaskAction(dev.TaskID, "merge"); err != nil {
		t.Fatal(err)
	}
	in, _ := s.NextRun(sp)
	if in == nil || in.Kind != "integrate" {
		t.Fatalf("integrate: %+v", in)
	}
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "def" + dev.TaskID[2:]})
	return dev.TaskID
}

func walked(status, step string, proof bool) store.RunResult {
	inv := &model.Investigation{Conclusion: "走到第二步", EvidenceLevel: "external", Evidence: []model.InvestigationEvidence{},
		Journey: &model.JourneyResult{Status: status, Steps: []model.JourneyStep{{Step: "点连接", Status: "pass"}, {Step: "看到已连接", Status: step, Note: "实际看到的"}}}}
	if proof {
		inv.Evidence = append(inv.Evidence, model.InvestigationEvidence{File: "evidence/a.png", Artifact: "A-1"})
	}
	return store.RunResult{Outcome: "succeeded", Investigation: inv}
}

// T-888 C2: a journey waits for a space with journey support and can run after the space upgrades.
func TestJourneyTakenAfterSpaceUpdatesToJourney(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	old := store.Detected{OS: "linux", Engines: []string{"claude", "script"}, Revision: 12, AutoUpdate: true,
		Features: []string{store.FeatureAutoUpdate, store.FeatureInvestigate}}
	if _, err := s.Hello(sp, "v1", old, nil); err != nil {
		t.Fatal(err)
	}
	made, err := s.CreateTasks("demo", "连接 GitHub", []store.NewTask{{
		Title: "授权接口", Bot: "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当请求时，应返回结果"}},
		Journey:  &model.Journey{Text: "点连接 → 看到已连接"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	land(t, s, sp)
	tasks, err := s.Tasks("demo")
	if err != nil {
		t.Fatal(err)
	}
	var walkID string
	for _, task := range tasks {
		if task.ParentID == made[0].ParentID && task.Kind == "investigate" {
			walkID = task.ID
			break
		}
	}
	if walkID == "" {
		t.Fatal("dispatch did not create a journey task")
	}
	if run, err := s.NextRun(sp); err != nil || run != nil {
		t.Fatalf("revision-12 space should leave the journey queued: %+v %v", run, err)
	}
	const missing = "缺 " + store.FeatureJourney
	if got := waiting(t, s, walkID); !strings.Contains(got, missing) {
		t.Fatalf("waiting = %q, want %q", got, missing)
	}

	updated := old
	updated.Revision = store.SpaceRevision
	if updated.Revision <= old.Revision {
		t.Fatalf("space cannot install the journey build at revision %d over revision %d", updated.Revision, old.Revision)
	}
	updated.Features = append(old.Features, store.FeatureJourney)
	if _, err := s.Hello(sp, "v2", updated, nil); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, walkID); strings.Contains(got, missing) {
		t.Fatalf("waiting = %q after the update, still reports %q", got, missing)
	}
	if run, err := s.NextRun(sp); err != nil || run == nil || run.TaskID != walkID || run.Kind != "investigate" || !run.Services {
		t.Fatalf("updated space did not take the journey with services: %+v %v", run, err)
	}
}

// A feature is done only when it was really used: the walk waits for every task, a failed walk keeps the
// feature open and waits for the fix, and only a proved walk closes it.
func TestFeatureIsDoneOnlyWhenItsJourneyWasWalked(t *testing.T) {
	s, sp := journeySpace(t)
	crit := []model.Criterion{{Text: "当请求时，应返回结果"}}
	made, err := s.CreateTasks("demo", "连接 GitHub", []store.NewTask{
		{Title: "授权接口", Bot: "demo-dev-1", Criteria: crit, Journey: &model.Journey{Text: "点连接 → 授权 → 看到已连接", Needs: []string{"GitHub App 的 Client ID"}}},
		{Title: "设置页面", Bot: "demo-dev-1", Criteria: crit},
	})
	if err != nil {
		t.Fatal(err)
	}
	parent := made[0].ParentID
	tasks, _ := s.Tasks("demo")
	var walk model.Task
	for _, x := range tasks {
		if x.ParentID == parent && x.Kind == "investigate" {
			walk = x
		}
	}
	if walk.ID == "" || len(walk.Deps) != 2 {
		t.Fatalf("no walk behind the tasks: %+v", walk)
	}
	state := func(id string) string { x, _ := s.Task(id); return x.State }

	land(t, s, sp)
	land(t, s, sp)
	if state(parent) == "done" {
		t.Fatal("the feature must stay open until it was walked")
	}
	run, _ := s.NextRun(sp)
	if run == nil || run.TaskID != walk.ID || !run.Services || !run.Engine.ReadOnly || run.Engine.Effort != store.VerifyEffort {
		t.Fatalf("walk run: %+v", run)
	}
	if !strings.Contains(run.Brief, "点连接 → 授权 → 看到已连接") || !strings.Contains(run.Brief, "GitHub App 的 Client ID") {
		t.Fatalf("brief:\n%s", run.Brief)
	}
	// Says pass, but a step of its own failed.
	s.FinishRun(sp, run.RunID, walked("pass", "fail", true))
	if got, _ := s.Task(walk.ID); got.State != "parked" || !s.InTriage(walk.ID) || state(parent) == "done" {
		t.Fatalf("a failed walk goes to PM and keeps the feature open: %+v", got)
	}

	// PM adds the fix under the feature: the walk waits for it and starts over.
	if _, err := s.CreateTasks("demo", "", []store.NewTask{{Title: "接上回调", Bot: "demo-dev-1", Criteria: crit, Parent: parent}}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(walk.ID); got.State != "ready" || len(got.Deps) != 3 || s.InTriage(walk.ID) {
		t.Fatalf("the walk should wait for the fix: %+v", got)
	}
	land(t, s, sp)
	run, _ = s.NextRun(sp)
	if run == nil || run.TaskID != walk.ID || run.Engine.SessionID != "" || !strings.Contains(run.Brief, "上一次没走通的地方") {
		t.Fatalf("second walk: %+v", run)
	}
	// A pass that left no evidence does not count.
	s.FinishRun(sp, run.RunID, walked("pass", "pass", false))
	if state(walk.ID) != "parked" {
		t.Fatalf("a walk without evidence passed: %s", state(walk.ID))
	}
	if _, err := s.TaskAction(walk.ID, "retry"); err != nil {
		t.Fatal(err)
	}
	run, _ = s.NextRun(sp)
	if run == nil || run.TaskID != walk.ID {
		t.Fatalf("third walk: %+v", run)
	}
	s.FinishRun(sp, run.RunID, walked("pass", "pass", true))
	if state(walk.ID) != "done" || state(parent) != "done" {
		t.Fatalf("walked: walk %s, feature %s", state(walk.ID), state(parent))
	}
}

// Something only the person can give is his to answer at once, not PM's to retry.
func TestBlockedJourneyAsksThePerson(t *testing.T) {
	s, sp := journeySpace(t)
	made, err := s.CreateTasks("demo", "", []store.NewTask{{Title: "授权接口", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当请求时，应返回结果"}},
		Journey: &model.Journey{Text: "点连接 → 看到已连接"}}})
	if err != nil {
		t.Fatal(err)
	}
	if made[0].ParentID == "" {
		t.Fatal("a single task with a journey needs a container too")
	}
	land(t, s, sp)
	run, _ := s.NextRun(sp)
	res := walked("blocked", "blocked", true)
	res.Investigation.Journey.Missing = []string{"Client ID 没有填"}
	s.FinishRun(sp, run.RunID, res)
	if got, _ := s.Task(run.TaskID); got.State != "parked" || s.InTriage(run.TaskID) || !strings.Contains(got.LastReport, "Client ID 没有填") {
		t.Fatalf("blocked walk: %+v", got)
	}
	ds, _ := s.DecisionsFor("demo", "open")
	for _, d := range ds {
		if d.TaskID == run.TaskID && d.State == "open" {
			return
		}
	}
	t.Fatalf("no card for him: %+v", ds)
}

// A task canceled and replaced does not leave the walk waiting for it forever.
func TestJourneyDropsCanceledTasks(t *testing.T) {
	s, _ := journeySpace(t)
	crit := []model.Criterion{{Text: "当请求时，应返回结果"}}
	made, err := s.CreateTasks("demo", "连接", []store.NewTask{
		{Title: "授权", Bot: "demo-dev-1", Criteria: crit, Journey: &model.Journey{Text: "点连接 → 看到已连接"}},
		{Title: "页面", Bot: "demo-dev-1", Criteria: crit},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.TaskAction(made[0].ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	fresh, err := s.CreateTasks("demo", "", []store.NewTask{{Title: "换一种授权", Bot: "demo-dev-1", Criteria: crit, Parent: made[0].ParentID}})
	if err != nil {
		t.Fatal(err)
	}
	tasks, _ := s.Tasks("demo")
	for _, x := range tasks {
		if x.Kind == "investigate" {
			if len(x.Deps) != 2 || x.Deps[0] != made[1].ID || x.Deps[1] != fresh[0].ID {
				t.Fatalf("deps = %v", x.Deps)
			}
			return
		}
	}
	t.Fatal("no walk")
}
