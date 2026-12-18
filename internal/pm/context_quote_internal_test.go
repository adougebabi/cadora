package pm

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
)

// What he quoted, and which card his choice answers, reach PM with his words.
func TestUserContextQuoteAndDecision(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	pmMsg, err := st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "T-532 有 10 处问题：1. 标题被 chip 挤没……"})
	if err != nil {
		t.Fatal(err)
	}
	reply, err := st.PostUserReply("pm:demo", "按照这个提修改意见", "", nil, pmMsg.ID)
	if err != nil {
		t.Fatal(err)
	}
	got := a.userContext(*reply, map[string]model.Message{})
	if !strings.Contains(got, "他引用了你之前的一条消息") || !strings.Contains(got, "T-532 有 10 处问题") {
		t.Fatalf("quote context: %q", got)
	}
	d, err := st.AskPMDecision("demo", "T-532", "T-532 的原型要打回出第二版吗？", "", []model.Option{{Label: "打回出第二版", Recommended: true}, {Label: "直接开工"}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, choice, err := st.DecideWithReply(d.ID, d.Options[0].ID)
	if err != nil || choice == nil {
		t.Fatal(err)
	}
	if got := a.userContext(*choice, nil); !strings.Contains(got, "决策卡 "+d.ID+"「T-532 的原型要打回出第二版吗？」") {
		t.Fatalf("decision context: %q", got)
	}
	plain, _ := st.PostUserMessage("pm:demo", "你好", "")
	if got := a.userContext(*plain, nil); got != "" {
		t.Fatalf("plain message gets context: %q", got)
	}
}

// Several messages of his waiting at once are answered in one turn, not once each.
func TestQueuedMessagesAreOneTurn(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	q := make(chan job, 8)
	for _, text := range []string{"先看一下 T-532", "顺便看下队列", "还有设置页"} {
		m, err := st.PostUserMessage("pm:demo", text, "")
		if err != nil {
			t.Fatal(err)
		}
		a.pending.Add(1)
		q <- job{conversation: "pm:demo", message: m}
	}
	close(q)
	a.worker(q)
	ms, _ := st.Messages("pm:demo")
	replies := 0
	for _, m := range ms {
		if m.Author == "pm" && m.Kind == "progress" { // one per turn
			replies++
		}
	}
	if replies != 1 {
		for _, m := range ms {
			t.Logf("%s/%s %v", m.Author, m.Kind, m.Body["text"])
		}
		t.Fatalf("three waiting messages got %d turns", replies)
	}
}
