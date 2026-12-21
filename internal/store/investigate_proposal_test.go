package store

import (
	"slices"
	"testing"

	"cadora/internal/model"
)

func TestDeclineInvestigationProposalOnDoneTask(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	s.testExec(t, "UPDATE tasks SET kind='investigate', state='done' WHERE id='T-1'")
	s.testExec(t, "UPDATE runs SET state='succeeded' WHERE task_id='T-1'")
	id, err := s.proposalDecision("demo", "T-1", model.InvestigationProposal{Title: "调查建议"})
	if err != nil {
		t.Fatal(err)
	}

	checkPending := func(want int) {
		t.Helper()
		inbox, err := s.Inbox()
		if err != nil || len(inbox) != want {
			t.Fatalf("inbox: %v %+v, want %d", err, inbox, want)
		}
		if want == 1 {
			actions := []model.Action{
				{ID: "create", Label: "建任务"},
				{ID: "skip", Label: "先不做", Primary: true},
			}
			if inbox[0].ID != "decision:"+id || !slices.Equal(inbox[0].Actions, actions) {
				t.Fatalf("proposal item: %+v", inbox[0])
			}
		}
		status, err := s.Status("demo")
		if err != nil || status.WaitingOnPerson.Count != want {
			t.Fatalf("project status: %v %+v, want %d pending", err, status, want)
		}
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		sit, err := situation(tx, "demo", model.ProjectSettings{}, s.now())
		if err != nil || sit.WaitingOnPerson != want {
			t.Fatalf("scheduler: %v %+v, want %d pending", err, sit, want)
		}
	}
	checkPending(1)

	// Existing proposals use the same option ID as flow cards that skip a step.
	d, reply, err := s.DecideWithReplyAs(id, "skip", "小林")
	if err != nil || d.State != "answered" || d.Choice != "skip" || d.StepSkip != nil || reply != nil {
		t.Fatalf("decline: %v %+v %+v", err, d, reply)
	}
	checkPending(0)
	tasks, err := s.Tasks("demo")
	if err != nil || len(tasks) != 1 || tasks[0].State != "done" || len(tasks[0].StepSkips) != 0 {
		t.Fatalf("source task changed or a task was created: %v %+v", err, tasks)
	}
	msgs, err := s.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(msgs, func(m model.Message) bool {
		return m.Kind == "decision" && m.Body["decisionId"] == id && m.Body["chosen"] == "skip"
	}) {
		t.Fatalf("PM card did not show the choice: %+v", msgs)
	}
}

func TestInvestigationProposalCreateRollsBackOnTaskFailure(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	id, err := s.proposalDecision("demo", "T-1", model.InvestigationProposal{Title: "调查建议"})
	if err != nil {
		t.Fatal(err)
	}
	s.testExec(t, `CREATE TRIGGER fail_proposal_task BEFORE INSERT ON tasks
		BEGIN SELECT RAISE(ABORT, 'test task insert failure'); END`)
	if _, err := s.Decide(id, "create"); err == nil {
		t.Fatal("expected task creation to fail")
	}
	decisions, err := s.Decisions("open")
	if err != nil || len(decisions) != 1 || decisions[0].ID != id || decisions[0].Choice != "" {
		t.Fatalf("decision should remain open: %v %+v", err, decisions)
	}
	msgs, err := s.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(msgs, func(m model.Message) bool {
		return m.Kind == "decision" && m.Body["decisionId"] == id && m.Body["chosen"] == nil
	}) {
		t.Fatalf("PM card should remain open: %+v", msgs)
	}
}
