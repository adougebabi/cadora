package store

import (
	"strings"
	"testing"

	"cadora/internal/model"
)

// cadora: T-694 C1
// cadora: T-694 C2
//
// Several reminders land in the same minute from different sources: a parked task, an investigation
// suggestion raised about that same task, a parked task that already has its own decision card, and a
// plain parked task. Only the true duplicate (the failure card of the task whose decision already asks
// the person what to do) is merged away; the suggestion must not take the parked task's card with it.
// Every pending source shows exactly once, item ids are unique, and the per-group counts add up to the
// pending total the sidebar shows.
func TestInboxDedupKeepsDistinctItems(t *testing.T) {
	s, _ := schedSetup(t, "medium", "medium", "medium")
	now := s.now()
	for _, id := range []string{"T-1", "T-2", "T-3"} {
		s.testExec(t, "UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", id+" 验收脚本执行失败", now, id)
	}

	// T-1: an investigation suggestion from another conversation is about T-1, not its failure.
	prop, err := s.proposalDecision("demo", "T-1", model.InvestigationProposal{Title: "合并两个重复的入口"})
	if err != nil {
		t.Fatal(err)
	}
	// T-2: the decision card already asks what to do with the parked task; its failure card is the duplicate.
	ask, err := s.AskDecision("demo", "T-2", "T-2 要重试这一步吗？", []model.Option{{ID: "retry", Label: "重试", Recommended: true}, {ID: "cancel", Label: "取消任务"}})
	if err != nil {
		t.Fatal(err)
	}

	inbox, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]int{}
	for _, it := range inbox {
		ids[it.ID]++
	}
	for id, n := range ids {
		if n != 1 {
			t.Fatalf("%s appears %d times: %+v", id, n, inbox)
		}
	}
	for _, id := range []string{"failure:T-1", "failure:T-3", "decision:" + prop, "decision:" + ask.ID} {
		if ids[id] != 1 {
			t.Fatalf("%s missing from inbox: %+v", id, inbox)
		}
	}
	if ids["failure:T-2"] != 0 {
		t.Fatalf("failure:T-2 duplicates decision %s: %+v", ask.ID, inbox)
	}

	// Group counts (by kind) must add up to the list and to the pending total.
	groups := map[string]int{}
	pending := 0
	for _, it := range inbox {
		groups[it.Kind]++
		if !it.Waiting {
			pending++
		}
	}
	if groups["failure"] != 2 || groups["decision"] != 2 {
		t.Fatalf("group counts = %v, want failure 2 / decision 2: %+v", groups, inbox)
	}
	sum := 0
	for _, n := range groups {
		sum += n
	}
	if sum != len(inbox) {
		t.Fatalf("group counts %v sum to %d, list has %d", groups, sum, len(inbox))
	}
	convs, err := s.Conversations()
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range convs {
		if c.ID == "inbox" && c.Pending != pending {
			t.Fatalf("sidebar pending %d, inbox shows %d pending", c.Pending, pending)
		}
	}
	for _, it := range inbox {
		if it.Kind == "failure" && !strings.Contains(it.Detail, "验收脚本执行失败") {
			t.Fatalf("failure detail changed: %+v", it)
		}
	}
}
