package store_test

// cadora: T-982 C4
// cadora: T-982 C5
// Guard test: the behavior already holds on the baseline.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// Plan rounds written to a database file are all there when another Store opens that file, and a round added after
// the reopening joins them.
func TestPlanHistorySurvivesReopeningFileStore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.Close() }()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := s.JoinSpace(code, "planner", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddBoundBot("demo", "plan", "方案", sp, "claude"); err != nil {
		t.Fatal(err)
	}

	approach := func(round int) string {
		return fmt.Sprintf("  第 %d 轮正文\n\n", round) + strings.Repeat("落盘的长文本  \n", 500*round)
	}
	question := func(round int) string { return fmt.Sprintf("第 %d 轮的疑问？", round) }
	supplement := func(round int) string { return fmt.Sprintf("第 %d 轮对上一版的补充", round) }
	reply := func(round int) string { return fmt.Sprintf("第 %d 轮的答复", round) }
	version := func(round int) *model.TechPlan {
		p := samplePlan()
		p.Approach = approach(round)
		p.Questions = []model.PlanQuestion{{Question: question(round), Options: []model.PlanOption{{Label: "可以"}}}}
		return p
	}

	id, _ := deliverPlan(t, s, sp, "落盘", version(1))
	var outcomes []model.PlanAnswerOutcome
	rewrite := func(round int) {
		t.Helper()
		if _, err := s.RevisePlanWithAnswers(id, round-1, "", []store.PlanCardAnswer{{Question: 1, Text: reply(round - 1)}}); err != nil {
			t.Fatal(err)
		}
		run := nextPlanRun(t, s, sp, id)
		outcomes = append(outcomes, outcome(rewriteAnswerID(t, run.Brief, reply(round-1)), supplement(round), fmt.Sprintf("v%d:q1", round-1)))
		p := version(round)
		p.AnswerOutcomes = append([]model.PlanAnswerOutcome{}, outcomes...)
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: p}); err != nil {
			t.Fatal(err)
		}
	}
	read := func() *model.PlanVersion {
		t.Helper()
		task, err := s.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		if task.Plan == nil {
			t.Fatal("no plan")
		}
		return task.Plan
	}
	check := func(rounds int) {
		t.Helper()
		plan := read()
		got := append(append([]model.PlanVersion{}, plan.History...), *plan)
		if len(got) != rounds || len(plan.Answers) != rounds-1 {
			t.Fatalf("got %d rounds and %d answers, want %d and %d", len(got), len(plan.Answers), rounds, rounds-1)
		}
		for i, a := range plan.Answers {
			if a.Version != i+1 || a.Text != reply(i+1) {
				t.Errorf("answer %d = %+v", i, a)
			}
		}
		for i, v := range got {
			round := i + 1
			if v.Version != round || v.Plan.Approach != approach(round) {
				t.Errorf("position %d: version %d, approach of %d bytes, want version %d, %d bytes", i, v.Version, len(v.Plan.Approach), round, len(approach(round)))
			}
			if len(v.Plan.Questions) != 1 || v.Plan.Questions[0].Question != question(round) {
				t.Errorf("round %d questions = %+v", round, v.Plan.Questions)
			}
			if n := len(v.Plan.AnswerOutcomes); n != i || n > 0 && v.Plan.AnswerOutcomes[n-1].Applied != supplement(round) {
				t.Errorf("round %d supplements = %+v", round, v.Plan.AnswerOutcomes)
			}
		}
	}
	reopen := func() {
		t.Helper()
		before := read()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		if info, err := os.Stat(path); err != nil || info.Size() == 0 {
			t.Fatalf("no database file on disk: %v", err)
		}
		if s, err = store.Open(path); err != nil {
			t.Fatal(err)
		}
		if after := read(); !reflect.DeepEqual(after, before) {
			t.Errorf("plan changed over the reopening:\nbefore %+v\nafter  %+v", before, after)
		}
	}

	rewrite(2)
	rewrite(3)
	reopen()
	check(3)
	rewrite(4)
	reopen()
	check(4)
}

// historyTestsWithoutPass re-runs this test binary for exactly the named tests, as `go test -run '^(...)$' -v` does, and
// returns those without a "--- PASS: <name>" line. The exit code alone proves nothing: it is 0 when no test matches.
func historyTestsWithoutPass(t *testing.T, names ...string) (missing []string) {
	t.Helper()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(binary, "-test.run", "^("+strings.Join(names, "|")+")$", "-test.v", "-test.count=1", "-test.timeout=2m").CombinedOutput()
	if err != nil {
		t.Fatalf("run %v: %v\n%s", names, err, out)
	}
	for _, name := range names {
		if !strings.Contains("\n"+string(out), "\n--- PASS: "+name+" (") {
			missing = append(missing, name)
		}
	}
	return missing
}

// Renaming, removing or skipping a T-982 test fails here instead of passing as "no tests to run".
func TestPlanHistoryTestsReallyRun(t *testing.T) {
	if missing := historyTestsWithoutPass(t, "TestPlanHistorySurvivesReopeningFileStore"); len(missing) != 0 {
		t.Errorf("no PASS line for %v", missing)
	}
	// The check itself must notice a name that matches nothing, although that run exits 0.
	const absent = "TestPlanHistoryNoSuchTest"
	if missing := historyTestsWithoutPass(t, absent); len(missing) != 1 || missing[0] != absent {
		t.Errorf("a run without matching tests was taken for a pass: missing = %v", missing)
	}
}
