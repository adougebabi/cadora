package store

import (
	"encoding/json"
	"testing"

	"cadora/internal/model"
)

// cadora: T-833 C1
//
// An open decision in the inbox carries its complete card: question, situation and every option with its
// detail and recommendation. It does not depend on the chat still having the card on its newest page.
func TestInboxCarriesCompleteDecision(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	asked, err := s.AskPMDecision("demo", "T-1", "先修哪个？", "两个入口都打不开。", []model.Option{
		{ID: "a", Label: "甲", Detail: "先修登录页", Recommended: true},
		{ID: "b", Label: "乙", Detail: "先修首页"},
		{ID: "c", Label: "都不修", Detail: "等下个版本"},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	// An imported decision has no chat card.
	if _, err := s.db.Exec(`INSERT INTO decisions(id,project_id,question,options,state,created) VALUES('D-900','demo','旧决策？','[{"id":"ok","label":"好","detail":"照做"}]','open',1)`); err != nil {
		t.Fatal(err)
	}

	type card struct {
		ID, ConversationID, Kind, DecisionID, Question, Situation string
		Options                                                   []model.Option
	}
	read := func(items []model.InboxItem) map[string]card {
		raw, err := json.Marshal(items)
		if err != nil {
			t.Fatal(err)
		}
		var decoded []struct {
			ID       string
			Decision *card
		}
		if err := json.Unmarshal(raw, &decoded); err != nil {
			t.Fatal(err)
		}
		out := map[string]card{}
		for _, it := range decoded {
			if it.Decision != nil {
				out[it.ID] = *it.Decision
			}
		}
		return out
	}
	all, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	scoped, err := s.InboxFor("demo")
	if err != nil {
		t.Fatal(err)
	}
	for name, items := range map[string][]model.InboxItem{"all": all, "project": scoped} {
		got := read(items)
		c := got["decision:"+asked.ID]
		if c.ID == "" || c.ConversationID != "pm:demo" || c.Kind != "decision" || c.DecisionID != asked.ID || c.Question != "先修哪个？" || c.Situation != "两个入口都打不开。" {
			t.Fatalf("%s: decision card = %+v", name, c)
		}
		if len(c.Options) != 3 || c.Options[0].Detail != "先修登录页" || !c.Options[0].Recommended || c.Options[1].Detail != "先修首页" || c.Options[1].Recommended || c.Options[2].Label != "都不修" || c.Options[2].Detail != "等下个版本" {
			t.Fatalf("%s: options = %+v", name, c.Options)
		}
		old := got["decision:D-900"]
		if old.ID != "" || old.Question != "旧决策？" || len(old.Options) != 1 || old.Options[0].Detail != "照做" {
			t.Fatalf("%s: decision without a card = %+v", name, old)
		}
	}
}
