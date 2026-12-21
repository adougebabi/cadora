package pm

import (
	"context"
	"io"
	"log"
	"strings"
	"sync"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

func TestSplitReplies(t *testing.T) {
	batch := []*model.Message{{ID: "m1"}, {ID: "m2"}, {ID: "m3"}}
	parts := splitReplies("好的，分开说：\n<reply to=\"#1\">登录页改好了</reply>\n<reply to=\"#2,#3\">这两件是一回事，建了 T-9</reply>", batch)
	if len(parts) != 2 || parts[0].replyTo != "m1" || parts[1].replyTo != "m2" {
		t.Fatalf("parts = %+v", parts)
	}
	if !strings.HasPrefix(parts[0].text, "好的，分开说：") || !strings.HasSuffix(parts[0].text, "登录页改好了") {
		t.Fatalf("outside text not kept with the first part: %q", parts[0].text)
	}
	if p := splitReplies("没有分段的回复", batch); len(p) != 1 || p[0].replyTo != "" || p[0].text != "没有分段的回复" {
		t.Fatalf("plain = %+v", p)
	}
	if p := splitReplies(`<reply to="#7">越界</reply>`, batch); len(p) != 1 || p[0].replyTo != "" {
		t.Fatalf("unknown number quoted: %+v", p)
	}
	if got := plainReply(`<reply to="#1">一</reply><reply to="#2">二`); got != "一\n\n二" {
		t.Fatalf("streaming text = %q", got)
	}
}

// stepModel answers each call with next(req); the first call can be held until release is closed.
type stepModel struct {
	provider.Mock
	mu      sync.Mutex
	hold    chan struct{}
	started chan struct{}
	seen    []string // the last message of each request
	next    func(n int, req provider.Request) provider.Response
}

func (p *stepModel) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	p.mu.Lock()
	n := len(p.seen)
	last := req.Messages[len(req.Messages)-1].Content
	p.seen = append(p.seen, last)
	p.mu.Unlock()
	if n == 0 && p.hold != nil {
		close(p.started)
		<-p.hold
	}
	return p.next(n, req), nil
}

func pmTexts(t *testing.T, st *store.Store) []model.Message {
	t.Helper()
	msgs, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Message
	for _, m := range msgs {
		if m.Author == "pm" && m.Kind == "text" {
			out = append(out, m)
		}
	}
	return out
}

// A message he sends while PM is working joins the running turn, and PM answers both, each reply quoting
// the message it answers.
func TestMessageDuringTurnIsFoldedAndQuoted(t *testing.T) {
	var a *Agent
	var second *model.Message
	var st *store.Store
	p := &stepModel{}
	p.next = func(n int, req provider.Request) provider.Response {
		if n == 0 {
			// While PM looks something up, he writes again.
			second, _ = st.PostUserMessage("pm:demo", "顺便把按钮改成圆角", "")
			a.Handle(second)
			return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{
				ID: "l1", Type: "function", Function: provider.FunctionCall{Name: "list_tasks", Arguments: "{}"}}}}}
		}
		return provider.Response{Message: provider.Message{Content: `<reply to="#1">登录页在排队了</reply><reply to="#2">圆角记下了</reply>`}}
	}
	st, a = helperSetup(t, p, nil)
	first, _ := st.PostUserMessage("pm:demo", "登录页改好了吗", "")
	a.Handle(first)
	a.Wait()
	if len(p.seen) != 2 {
		t.Fatalf("model calls = %d, want 2 (one turn)", len(p.seen))
	}
	if !strings.Contains(p.seen[1], "#2「顺便把按钮改成圆角」") {
		t.Fatalf("second step did not see the new message: %q", p.seen[1])
	}
	got := pmTexts(t, st)
	if len(got) != 2 {
		t.Fatalf("PM replies = %d, want 2", len(got))
	}
	if got[0].Body["replyToMessageId"] != first.ID || got[1].Body["replyToMessageId"] != second.ID {
		t.Fatalf("quotes = %v, %v", got[0].Body["replyToMessageId"], got[1].Body["replyToMessageId"])
	}
	if got[0].Body["text"] != "登录页在排队了" || got[1].Body["text"] != "圆角记下了" {
		t.Fatalf("texts = %q, %q", got[0].Body["text"], got[1].Body["text"])
	}
}

// Report-backs queued in front of him wait: his message is answered first, and the reports that piled up
// are told in one turn.
func TestHisMessageGoesBeforeQueuedReports(t *testing.T) {
	p := &stepModel{hold: make(chan struct{}), started: make(chan struct{})}
	p.next = func(n int, req provider.Request) provider.Response {
		return provider.Response{Message: provider.Message{Content: "好的"}}
	}
	st, _ := opsSetup(t)
	a := New(st, p)
	a.Log = log.New(io.Discard, "", 0)
	var reps []store.Report
	for _, title := range []string{"甲", "乙"} {
		task, err := st.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		reps = append(reps, store.Report{TaskID: task.ID, ProjectID: "demo", Conversation: "pm:demo", Key: "done"})
	}
	busy, _ := st.PostUserMessage("pm:demo", "第一句", "")
	a.Handle(busy)
	<-p.started // PM is answering the first message
	for i := range reps {
		a.enqueue(job{conversation: "pm:demo", report: &reps[i]})
	}
	later, _ := st.PostUserMessage("pm:demo", "第二句", "")
	a.Handle(later)
	close(p.hold)
	a.Wait()
	if len(p.seen) != 3 {
		t.Fatalf("model calls = %d (%q), want 3: first, second, one report turn", len(p.seen), p.seen)
	}
	if !strings.Contains(p.seen[1], "第二句") {
		t.Fatalf("his second message waited behind the reports: %q", p.seen[1])
	}
	if !strings.Contains(p.seen[2], "### 2") || !strings.Contains(p.seen[2], "甲") || !strings.Contains(p.seen[2], "乙") {
		t.Fatalf("reports not told together: %q", p.seen[2])
	}
}
