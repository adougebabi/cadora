package store_test

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"cadora/internal/seed"
	"cadora/internal/store"
)

func queuedPlanRuns(t *testing.T, s *store.Store, taskID string) int {
	t.Helper()
	runs, err := s.Runs(taskID)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, r := range runs {
		if r.Kind == "plan" && r.State == "queued" {
			n++
		}
	}
	return n
}

// cadora: T-906 C1
// Submitting the same answer again succeeds without doing anything: one answer, one rewrite, one new version.
func TestPlanAnswerRepeatedSubmission(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())
	answers := []store.PlanCardAnswer{{Question: 1, Text: "分批"}, {Question: 2, Text: ""}, {Question: 3, Text: ""}}
	const note = "注意夜间窗口"
	submit := func() error {
		_, err := s.RefinePlanWithAnswers(id, 1, note, answers)
		return err
	}
	check := func(when string, queued int) {
		t.Helper()
		task, err := s.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		if n := len(task.Plan.Answers); n != 2 {
			t.Fatalf("%s: %d answers stored, want the card answer and the note once: %+v", when, n, task.Plan.Answers)
		}
		if n := queuedPlanRuns(t, s, id); n != queued {
			t.Fatalf("%s: %d rewrites queued, want %d", when, n, queued)
		}
		if task.Plan.Version != 1 {
			t.Fatalf("%s: version %d, want 1", when, task.Plan.Version)
		}
	}

	// A double click: the submissions arrive together.
	errs := make([]error, 4)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = submit()
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("submission %d: %v", i, err)
		}
	}
	check("queued", 1)

	// Anything different is not a repeat and is still refused while the bot has the version.
	if _, err := s.RefinePlanWithAnswers(id, 1, note, []store.PlanCardAnswer{{Question: 1, Text: "一次性"}}); err == nil {
		t.Fatal("a changed answer must not pass as a repeat")
	}
	check("after a changed answer", 1)

	run := nextPlanRun(t, s, sp, id)
	if err := submit(); err != nil {
		t.Fatalf("repeat while the bot writes: %v", err)
	}
	check("writing", 0)

	next := samplePlan()
	next.AnswerOutcomes = append(next.AnswerOutcomes,
		outcome(rewriteAnswerID(t, run.Brief, "分批"), "approach 第 1 段", "v1:q1"),
		outcome(rewriteAnswerID(t, run.Brief, note), "approach 第 1 段"))
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	if err := submit(); err == nil {
		t.Fatal("an answer to a replaced version must be refused")
	}
	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != "awaiting_approval" || task.Plan.Version != 2 || len(task.Plan.Answers) != 2 || queuedPlanRuns(t, s, id) != 0 {
		t.Fatalf("after v2: state %s, v%d, answers %+v", task.State, task.Plan.Version, task.Plan.Answers)
	}
}

// C2, C3: a blank or invalid submission is refused with the reason and leaves everything as it was.
func TestPlanAnswerRefusedLeavesNoTrace(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())
	for _, tc := range []struct {
		name, note, want string
		answers          []store.PlanCardAnswer
	}{
		{"nothing", "", "内容为空", nil},
		{"blank", " \n ", "内容为空", []store.PlanCardAnswer{{Question: 1, Text: " \t"}, {Question: 2}}},
		{"unknown question after a valid one", "", "不同问题", []store.PlanCardAnswer{{Question: 1, Text: "分批"}, {Question: 9, Text: "x"}}},
		{"same question twice", "", "不同问题", []store.PlanCardAnswer{{Question: 1, Text: "分批"}, {Question: 1, Text: "一次性"}}},
		{"too long after a valid one", "", "4000", []store.PlanCardAnswer{{Question: 1, Text: "分批"}, {Question: 2, Text: strings.Repeat("长", 4001)}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := s.RevisePlanWithAnswers(id, 1, tc.note, tc.answers); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want a refusal with %q", err, tc.want)
			}
			task, err := s.Task(id)
			if err != nil {
				t.Fatal(err)
			}
			if task.State != "awaiting_approval" || task.Plan.Version != 1 || len(task.Plan.Answers) != 0 || queuedPlanRuns(t, s, id) != 0 {
				t.Fatalf("a refused answer left a trace: state %s, plan %+v", task.State, task.Plan)
			}
		})
	}
}

// cadora: T-906 C4
// Reopening the database gives back the same plan detail, before and after an answer is submitted,
// and a repeat sent after the restart is still recognized.
func TestPlanAnswersAndRoundsSurviveRestart(t *testing.T) {
	const id = "T-91061"
	dir := t.TempDir()
	path := filepath.Join(dir, "control.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.Close() }()
	if err := seed.Demo(s, dir); err != nil {
		t.Fatal(err)
	}
	// What the detail shows about the plan: state, answers, open items and every round.
	detail := func() string {
		t.Helper()
		task, err := s.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		if task.Plan == nil || len(task.Plan.History) != 2 || len(task.Plan.Answers) < 2 {
			t.Fatalf("detail lacks its rounds or answers: %+v", task.Plan)
		}
		raw, err := json.Marshal(map[string]any{"state": task.State, "plan": task.Plan})
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	restart := func() {
		t.Helper()
		before := detail()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		if s, err = store.Open(path); err != nil {
			t.Fatal(err)
		}
		if after := detail(); after != before {
			t.Fatalf("detail changed over the restart:\nbefore %s\nafter  %s", before, after)
		}
	}
	submit := func() {
		t.Helper()
		if _, err := s.RefinePlanWithAnswers(id, 3, "", []store.PlanCardAnswer{{Question: 1, Text: "不限制"}}); err != nil {
			t.Fatal(err)
		}
	}

	restart()
	submit()
	restart()
	submit()
	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != "ready" || task.Plan.Version != 3 || len(task.Plan.Answers) != 3 || queuedPlanRuns(t, s, id) != 1 {
		t.Fatalf("after the restart: state %s, v%d, answers %+v", task.State, task.Plan.Version, task.Plan.Answers)
	}
}
