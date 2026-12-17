package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func reportCards(t *testing.T, s *store.Store) []model.Message {
	t.Helper()
	ms, err := s.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Message
	for _, m := range ms {
		if m.Kind == "decision" {
			out = append(out, m)
		}
	}
	return out
}

// C1–C3: two patrol sources, one question until recovery, then a fresh incident.
func TestQueueEscalationLifecycle(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	key := "claude"
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Engine: &key, EngineSpace: &sp}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "HTTP 502", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	patrol := func() {
		t.Helper()
		if err := s.ReportQueueProgress(); err != nil {
			t.Fatal(err)
		}
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	patrol()
	ds, err := s.Decisions("open")
	if err != nil || len(ds) != 1 || ds[0].TaskID != task.ID || len(ds[0].Options) != 2 || !ds[0].Options[0].Recommended {
		t.Fatalf("decisions %v: %+v", err, ds)
	}
	if len(reportCards(t, s)) != 1 {
		t.Fatal("expected one card")
	}
	for _, conv := range []string{"pm:demo", "group:demo"} {
		ms := pmMessages(t, s, conv)
		if len(ms) != 1 || !strings.Contains(msgText(ms[0]), "我查了") || !strings.Contains(msgText(ms[0]), "建议") || strings.Contains(msgText(ms[0]), "502") || !strings.Contains(msgDetail(ms[0]), "HTTP 502") {
			t.Fatalf("report: %+v", ms)
		}
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	patrol()
	ms := pmMessages(t, s, "pm:demo")
	if len(ms) != 2 || !strings.Contains(msgText(ms[1]), "我确认") || !strings.Contains(msgText(ms[1]), "恢复") {
		t.Fatalf("recovery: %+v", ms)
	}
	if got := reportCards(t, s); len(got) != 1 || got[0].Body["resolved"] != true {
		t.Fatalf("cards: %+v", got)
	}
	if _, err := s.Decide(ds[0].ID, ds[0].Options[0].ID); err == nil {
		t.Fatal("resolved decision still actionable")
	}
	if err := s.UnassignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	patrol()
	ds, err = s.Decisions("open")
	if err != nil || len(ds) != 1 || len(reportCards(t, s)) != 2 {
		t.Fatalf("recurrence: %+v %v", ds, err)
	}
	choice := ds[0].Options[1].ID
	if _, err := s.Decide(ds[0].ID, choice); err != nil {
		t.Fatal(err)
	}
	patrol()
	if len(reportCards(t, s)) != 2 || len(pmMessages(t, s, "pm:demo")) != 3 {
		t.Fatal("answer must not restart the incident")
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	patrol()
	if got := reportCards(t, s)[1].Body; got["chosen"] != choice || got["resolved"] != true {
		t.Fatalf("lost choice: %+v", got)
	}
}

// C1–C4: an unrecoverable run uses the existing retry action, with no second
// question from the PM watch loop and no raw output in either headline.
func TestFailedRunEscalation(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "检查", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetTaskOrigin("demo", []string{task.ID}, "pm:demo", "m1"); err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	const log = "原因：HTTP 502\n错误码：ECONNRESET"
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "failed", Summary: log}); err != nil {
		t.Fatal(err)
	}
	if reports, err := s.PendingReports(); err != nil || len(reports) != 0 {
		t.Fatalf("duplicate report: %+v %v", reports, err)
	}
	cards := reportCards(t, s)
	ms := pmMessages(t, s, "pm:demo")
	if len(cards) != 1 || len(ms) != 1 || !strings.Contains(msgDetail(ms[0]), log) {
		t.Fatalf("report: %+v %+v", cards, ms)
	}
	for _, bad := range []string{"502", "ECONNRESET", "：", "\n"} {
		if strings.Contains(msgText(ms[0])+cards[0].Body["question"].(string), bad) {
			t.Fatalf("leaked %q", bad)
		}
	}
	if _, err := s.Decide(cards[0].Body["decisionId"].(string), "retry"); err != nil {
		t.Fatal(err)
	}
	if got := reportCards(t, s)[0].Body; got["chosen"] != "retry" || got["resolved"] != true {
		t.Fatalf("card: %+v", got)
	}
	if ms := pmMessages(t, s, "pm:demo"); len(ms) != 2 || !strings.Contains(msgText(ms[1]), "我已经") {
		t.Fatalf("recovery: %+v", ms)
	}
}
