package store_test

import (
	"testing"
	"time"

	"cadora/internal/store"
)

// Handling a proposal records who and when; the knowledge view lists open ones first, then the newest
// handled ones, and a superseded open proposal is marked as replaced rather than left without a time.
func TestProposalReviewRecordsReviewer(t *testing.T) {
	s, c, _, _ := spaceSetup(t)
	a, err := s.ProposeKnowledge("demo", "rules/a", "# 甲\n\n规则甲。", "原因甲", "pm")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := s.ProposeKnowledge("demo", "rules/b", "# 乙\n\n规则乙。", "原因乙", "pm")
	old, _ := s.ProposeKnowledge("demo", "rules/c", "# 丙\n\n旧版。", "", "pm")
	c.add(time.Minute)
	open, _ := s.ProposeKnowledge("demo", "rules/c", "# 丙\n\n新版。", "", "pm")

	c.add(time.Minute)
	got, err := s.ReviewProposalAs(a.ID, false, "lin")
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "rejected" || got.Reviewer != "lin" || got.Reviewed != c.now().UnixMilli() {
		t.Fatalf("rejected proposal: %+v", got)
	}
	c.add(time.Minute)
	got, err = s.ReviewProposalAs(b.ID, true, "lin")
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "approved" || got.Reviewer != "lin" || got.Reviewed == 0 || got.TaskID == "" {
		t.Fatalf("approved proposal: %+v", got)
	}

	v, err := s.KnowledgeView("demo")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, p := range v.Proposals {
		ids = append(ids, p.ID)
	}
	want := []string{open.ID, b.ID, a.ID, old.ID}
	if len(ids) != len(want) {
		t.Fatalf("proposals %v, want %v", ids, want)
	}
	for i := range want {
		if ids[i] != want[i] {
			t.Fatalf("proposals %v, want %v", ids, want)
		}
	}
	if p := v.Proposals[3]; p.Reviewer != "新提案替换" || p.Reviewed == 0 {
		t.Fatalf("superseded proposal: %+v", p)
	}
}

// A proposal keeps the task it came out of, even after approval points task_id at the write task.
func TestProposalKeepsOriginTask(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	task, err := s.CreateTask("demo", store.NewTask{Title: "改按钮", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.ProposeKnowledgeFrom("demo", "rules/x", "# 叉\n\n规则。", "", "pm", task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if p.OriginTaskID != task.ID {
		t.Fatalf("origin %q, want %s", p.OriginTaskID, task.ID)
	}
	got, _ := s.ReviewProposal(p.ID, true)
	if got.OriginTaskID != task.ID || got.TaskID == "" || got.TaskID == task.ID {
		t.Fatalf("after approval: %+v", got)
	}
	// An unknown origin is dropped, not an error and not a dead link.
	q, err := s.ProposeKnowledgeFrom("demo", "rules/y", "# 乙\n\n规则。", "", "pm", "T-999")
	if err != nil || q.OriginTaskID != "" {
		t.Fatalf("unknown origin: %+v %v", q, err)
	}
}
