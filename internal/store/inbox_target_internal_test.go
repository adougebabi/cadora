package store

import (
	"database/sql"
	"testing"

	"cadora/internal/model"
)

// cadora: T-692 C1
// cadora: T-692 C2
// cadora: T-692 C4
//
// Every suggestion (investigation proposal) and plan (PM draft) in the inbox names the one message it
// was raised from, and that message exists in the named conversation. 查看详情 opens it there.
func TestInboxTargetUnique(t *testing.T) {
	s, _ := schedSetup(t, "medium")

	propA, err := s.proposalDecision("demo", "T-1", model.InvestigationProposal{Title: "合并两个重复的入口"})
	if err != nil {
		t.Fatal(err)
	}
	propB, err := s.proposalDecision("demo", "T-1", model.InvestigationProposal{Title: "去掉失效的缓存"})
	if err != nil {
		t.Fatal(err)
	}
	draft := func(conv string) (decision, message string) {
		t.Helper()
		m := model.Message{ConversationID: conv, Body: map[string]any{"text": "草案", "draft": "{}", "draftState": "open"}}
		d, err := s.AskPMDecision("demo", "", "先按这 2 个任务开工吗？", "", []model.Option{
			{ID: "build", Label: "没问题，开工吧", Recommended: true}, {ID: "edit", Label: "再调整一下"},
		}, &m)
		if err != nil {
			t.Fatal(err)
		}
		return d.ID, m.ID
	}
	planGroup, planGroupMsg := draft("group:demo") // drafted in the group: its confirmation card goes to PM chat
	planPM, planPMMsg := draft("")
	plain, err := s.AskDecision("demo", "T-1", "先修哪个？", []model.Option{{ID: "a", Label: "甲"}, {ID: "b", Label: "乙"}})
	if err != nil {
		t.Fatal(err)
	}

	// The same decisions echoed later in the other conversation must not win over where they were raised.
	if err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		for _, echo := range []struct{ conv, decision string }{
			{"pm:demo", planGroup}, {"group:demo", planPM}, {"group:demo", propA},
		} {
			if _, err := insertMessage(tx, s.now(), echo.conv, "pm", "text", map[string]any{"text": "提醒一下", "decisionId": echo.decision}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	inbox, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	byDecision := map[string]model.InboxItem{}
	for _, it := range inbox {
		if it.Kind == "decision" {
			byDecision[it.ID[len("decision:"):]] = it
		}
	}
	want := map[string]struct{ kind, conv, message string }{
		planGroup: {"plan", "group:demo", planGroupMsg},
		planPM:    {"plan", "pm:demo", planPMMsg},
	}
	for _, id := range []string{propA, propB} {
		var card string
		if err := s.db.QueryRow(`SELECT id FROM messages WHERE conversation_id='pm:demo' AND kind='decision' AND json_extract(body,'$.decisionId')=?`, id).Scan(&card); err != nil {
			t.Fatal(err)
		}
		want[id] = struct{ kind, conv, message string }{"proposal", "pm:demo", card}
	}

	seen := map[string]string{}
	for id, w := range want {
		it, ok := byDecision[id]
		if !ok {
			t.Fatalf("%s missing from inbox: %+v", id, inbox)
		}
		src := it.Source
		if src == nil || src.Kind != w.kind || src.ConversationID != w.conv || src.MessageID != w.message {
			t.Fatalf("%s source = %+v, want %+v", id, src, w)
		}
		if other, dup := seen[src.MessageID]; dup {
			t.Fatalf("%s and %s both point at message %s", id, other, src.MessageID)
		}
		seen[src.MessageID] = id
		msgs, err := s.Messages(src.ConversationID)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, m := range msgs {
			if m.ID == src.MessageID {
				found = m.Body["decisionId"] == id
			}
		}
		if !found {
			t.Fatalf("%s source %+v does not resolve to its message in %s", id, src, src.ConversationID)
		}
	}
	if it := byDecision[plain.ID]; it.Source != nil {
		t.Fatalf("an ordinary decision keeps its old route, got source %+v", it.Source)
	}
}
