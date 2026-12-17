package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

// A reversible PM decision takes its recommended option once he has left it unanswered past the timeout;
// PM gets the choice as an answer that says it timed out. A plain decision, one without a recommendation,
// and any decision when the project turned the timeout off, keep waiting; an answered one is left alone.
func TestDecisionTimeout(t *testing.T) {
	s, now, _, _ := patrolSetup(t, true, 0)
	opts := func() []model.Option {
		return []model.Option{{Label: "改派给开发-2", Recommended: true}, {Label: "继续等"}}
	}
	rev, err := s.AskPMDecisionReversible("demo", "", "T-1 卡在额度上，改派吗？", "开发-1 额度要到明天", opts())
	if err != nil {
		t.Fatal(err)
	}
	if want := now.Add(DefaultDecisionTimeoutHours * time.Hour).UnixMilli(); rev.AutoAt != want {
		t.Fatalf("autoAt = %d, want %d", rev.AutoAt, want)
	}
	plain, _ := s.AskPMDecision("demo", "", "要不要合并？", "", opts(), nil)
	noRec, _ := s.AskPMDecisionReversible("demo", "", "选哪个？", "", []model.Option{{Label: "甲"}, {Label: "乙"}})
	answered, _ := s.AskPMDecisionReversible("demo", "", "重试吗？", "", opts())
	if plain.AutoAt != 0 || noRec.AutoAt != 0 {
		t.Fatalf("only reversible decisions with a recommendation time out: %d %d", plain.AutoAt, noRec.AutoAt)
	}
	items, _ := s.Inbox()
	var shown bool
	for _, it := range items {
		shown = shown || it.ID == "decision:"+rev.ID && it.AutoAt == rev.AutoAt && strings.Contains(it.Detail, "前没回复就按推荐执行")
	}
	if !shown {
		t.Fatalf("inbox does not say when it will be taken: %+v", items)
	}

	if msgs, err := s.AutoDecisions(); err != nil || len(msgs) != 0 {
		t.Fatalf("nothing is due yet: %v %+v", err, msgs)
	}
	if _, err := s.Decide(answered.ID, answered.Options[1].ID); err != nil {
		t.Fatal(err)
	}
	*now = now.Add(DefaultDecisionTimeoutHours*time.Hour + time.Minute)
	msgs, err := s.AutoDecisions()
	if err != nil || len(msgs) != 1 {
		t.Fatalf("due: %v %+v", err, msgs)
	}
	if text, _ := msgs[0].Body["text"].(string); msgs[0].Body["auto"] != true || !strings.Contains(text, "系统按推荐选了「改派给开发-2」") {
		t.Fatalf("PM is not told it timed out: %+v", msgs[0].Body)
	}
	open, _ := s.Decisions("open")
	if len(open) != 2 || open[0].ID != plain.ID || open[1].ID != noRec.ID {
		t.Fatalf("still open: %+v", open)
	}
	if again, _ := s.AutoDecisions(); len(again) != 0 {
		t.Fatalf("taken twice: %+v", again)
	}

	// Off for the project: reversible decisions wait too.
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"decisionTimeoutHours": -1}`)); err != nil {
		t.Fatal(err)
	}
	if off, _ := s.AskPMDecisionReversible("demo", "", "再改派一次？", "", opts()); off.AutoAt != 0 {
		t.Fatalf("timeout off, autoAt = %d", off.AutoAt)
	}
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"decisionTimeoutHours": 100}`)); err == nil {
		t.Fatal("over 72 hours must be refused")
	}
}
