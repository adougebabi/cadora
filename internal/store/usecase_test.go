package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func usecaseSpace(t *testing.T) (*store.Store, *clock, string) {
	t.Helper()
	s, c, _, _ := spaceSetup(t)
	code, _ := s.CreateInvite()
	det := store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate, store.FeatureUsecase}}
	sp, _, err := s.JoinSpace(code, "walker", 1, nil, det)
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	return s, c, sp
}

var script = map[string]string{store.UsecaseEntry: "exit 1"}

func repro(code int, files map[string]string) store.RunResult {
	return store.RunResult{Outcome: "succeeded", Investigation: &model.Investigation{Conclusion: "等了两分钟还是旧版本"},
		Usecase: &store.UsecaseRun{Files: files, Code: code, Output: "旧版本", SHA: "old"}}
}

func fixTask(t *testing.T, s *store.Store) *model.Task {
	t.Helper()
	task, err := s.CreateTask("demo", store.NewTask{Title: "自动升级", Bot: "demo-dev-1", By: "pm", Criteria: []model.Criterion{{Text: "当升级失败时，应保留旧版本"}},
		Usecase: &store.UsecaseInput{Kind: "fix", Text: "服务端升级后，2 分钟内空间应该变成新版本"}})
	if err != nil {
		t.Fatal(err)
	}
	return task
}

func nextKind(t *testing.T, s *store.Store, sp, kind string) *store.RunSpec {
	t.Helper()
	r, err := s.NextRun(sp)
	if err != nil || r == nil || r.Kind != kind {
		t.Fatalf("next run: want %s, got %+v %v", kind, r, err)
	}
	return r
}

func pmTold(t *testing.T, s *store.Store, what string) bool {
	t.Helper()
	for _, conv := range []string{"pm:demo", "group:demo"} {
		msgs, _ := s.Messages(conv)
		for _, m := range msgs {
			if text, _ := m.Body["text"].(string); strings.Contains(text, what) {
				return true
			}
		}
	}
	return false
}

func usecases(t *testing.T, s *store.Store, sp string) []store.UsecaseWant {
	t.Helper()
	r, err := s.Hello(sp, "v", store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate, store.FeatureUsecase}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return r.Usecases
}

// The whole way: reproduce → develop → the same script verifies → merged → the same script again → "可以了" →
// replayed every day → broken again: PM has a fix with the same script.
func TestUsecaseFromReportToReplay(t *testing.T) {
	s, c, sp := usecaseSpace(t)
	task := fixTask(t, s)

	r := nextKind(t, s, sp, "investigate")
	if r.Usecase == nil || !r.Services || !strings.Contains(r.Brief, "2 分钟内空间应该变成新版本") {
		t.Fatalf("repro run: %+v", r)
	}
	if other, _ := s.NextRun(sp); other != nil {
		t.Fatalf("development started before the problem was reproduced: %+v", other)
	}
	s.FinishRun(sp, r.RunID, repro(store.UsecaseNotMet, script))

	dev := nextKind(t, s, sp, "dev")
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc"})
	ver := nextKind(t, s, sp, "verify")
	if ver.Usecase == nil || ver.Usecase.Files[store.UsecaseEntry] != "exit 1" {
		t.Fatalf("the verification has another script: %+v", ver.Usecase)
	}
	for _, cr := range ver.Criteria {
		if cr.ID == store.UsecaseCriterion {
			t.Fatal("the bot is asked to judge the use case")
		}
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}, {ID: store.UsecaseCheckID, Status: "pass", Criteria: []string{store.UsecaseCriterion}}}})
	if len(usecases(t, s, sp)) != 0 {
		t.Fatal("replayed before the merge")
	}
	if _, err := s.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	in := nextKind(t, s, sp, "integrate")
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "def1234"})
	if pmTold(t, s, "可以了") {
		t.Fatal("PM said it works before it was tried on the merged code")
	}

	w := usecases(t, s, sp)
	if len(w) != 1 || w[0].Target != "main" || w[0].Cases[task.ID][store.UsecaseEntry] != "exit 1" {
		t.Fatalf("after the merge: %+v", w)
	}
	if len(usecases(t, s, sp)) != 0 {
		t.Fatal("asked twice")
	}
	report := func(code int) {
		t.Helper()
		if err := s.SaveUsecases(sp, "demo", store.UsecaseReport{Head: "def1234", Tasks: []string{task.ID}, Results: map[string]store.UsecaseRun{task.ID: {Code: code, Output: "看到的"}}}); err != nil {
			t.Fatal(err)
		}
	}
	report(store.UsecaseMet)
	if !pmTold(t, s, "可以了") {
		t.Fatal("PM did not say it works")
	}

	c.t = c.t.Add(25 * time.Hour)
	if len(usecases(t, s, sp)) != 1 {
		t.Fatal("not replayed the next day")
	}
	before, _ := s.Tasks("demo")
	report(store.UsecaseNotMet)
	after, _ := s.Tasks("demo")
	if len(after) != len(before)+1 || !pmTold(t, s, "现在又坏了") {
		t.Fatalf("no fix for what broke: %d → %d tasks", len(before), len(after))
	}
	fix := nextKind(t, s, sp, "dev") // reproduced by the replay already
	if fix.TaskID == task.ID {
		t.Fatal("the old task ran again")
	}
	s.FinishRun(sp, fix.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abd"})
	if v := nextKind(t, s, sp, "verify"); v.Usecase == nil || v.Usecase.Files[store.UsecaseEntry] != "exit 1" {
		t.Fatalf("the fix is verified with another script: %+v", v.Usecase)
	}
}

func TestUsecaseNotReproducedStartsNothing(t *testing.T) {
	for name, res := range map[string]store.RunResult{
		"works already": repro(store.UsecaseMet, script),
		"script broke":  repro(2, script),
		"no script":     {Outcome: "succeeded", Investigation: &model.Investigation{Conclusion: "x"}, Usecase: &store.UsecaseRun{Code: 2, Missing: "没有写用例脚本"}},
		"needs an account": {Outcome: "succeeded", Investigation: &model.Investigation{Conclusion: "要账号",
			Journey: &model.JourneyResult{Status: "blocked", Missing: []string{"GitHub 测试账号"}}}},
	} {
		t.Run(name, func(t *testing.T) {
			s, _, sp := usecaseSpace(t)
			task := fixTask(t, s)
			r := nextKind(t, s, sp, "investigate")
			s.FinishRun(sp, r.RunID, res)
			for {
				n, _ := s.NextRun(sp)
				if n == nil {
					break
				}
				if n.TaskID == task.ID {
					t.Fatalf("development started: %+v", n)
				}
				s.FinishRun(sp, n.RunID, res)
			}
			// PM decides it cannot be shown by a script: the development goes on, judged by its criteria.
			if err := s.ReviseUsecase("demo", r.TaskID, "", true, "没法用脚本演示"); err != nil {
				t.Fatal(err)
			}
			if d := nextKind(t, s, sp, "dev"); d.TaskID != task.ID {
				t.Fatalf("%+v", d)
			}
			got, _ := s.Task(task.ID)
			for _, cr := range got.Criteria {
				if cr.ID == store.UsecaseCriterion {
					t.Fatal("a skipped use case still has to be proved")
				}
			}
		})
	}
}

func TestUsecaseThatCannotRunIsNotCalledBroken(t *testing.T) {
	s, c, sp := usecaseSpace(t)
	task := fixTask(t, s)
	s.FinishRun(sp, nextKind(t, s, sp, "investigate").RunID, repro(store.UsecaseNotMet, script))
	s.FinishRun(sp, nextKind(t, s, sp, "dev").RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc"})
	s.FinishRun(sp, nextKind(t, s, sp, "verify").RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}, {ID: store.UsecaseCheckID, Status: "pass", Criteria: []string{store.UsecaseCriterion}}}})
	s.TaskAction(task.ID, "merge")
	s.FinishRun(sp, nextKind(t, s, sp, "integrate").RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "def1234"})
	before, _ := s.Tasks("demo")
	for i := 0; i < 3; i++ {
		if len(usecases(t, s, sp)) != 1 {
			t.Fatalf("round %d: not asked", i)
		}
		if err := s.SaveUsecases(sp, "demo", store.UsecaseReport{Tasks: []string{task.ID}, Error: "服务没有起来"}); err != nil {
			t.Fatal(err)
		}
		if said := pmTold(t, s, "说不准它是好是坏"); said != (i == 2) {
			t.Fatalf("round %d: said = %v", i, said)
		}
		c.t = c.t.Add(61 * time.Minute)
	}
	if after, _ := s.Tasks("demo"); len(after) != len(before) || pmTold(t, s, "可以了") {
		t.Fatal("a run that broke was taken for a result")
	}
}

// A browser that does not open stops the work that needs it, once, and lets it go on when it is back.
func TestBrokenBrowserHoldsVerification(t *testing.T) {
	s, _, sp := usecaseSpace(t)
	if err := s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "browser", OK: true}}, nil, nil); err != nil {
		t.Fatal(err)
	}
	fixTask(t, s)
	det := store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate, store.FeatureUsecase}, BrowserTried: true, BrowserError: "libnss3 missing"}
	hello := func(d store.Detected) {
		t.Helper()
		if _, err := s.Hello(sp, "v1", d, nil); err != nil {
			t.Fatal(err)
		}
	}
	hello(det)
	hello(det)
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatalf("handed out without a browser: %+v %v", r, err)
	}
	msgs, _ := s.Messages("pm:demo")
	n := 0
	for _, m := range msgs {
		if text, _ := m.Body["text"].(string); strings.Contains(text, "浏览器打不开") {
			n++
		}
	}
	if n != 1 {
		t.Errorf("said %d times, want once", n)
	}
	det.BrowserError, det.Browser = "", true
	hello(det)
	nextKind(t, s, sp, "investigate")
}
