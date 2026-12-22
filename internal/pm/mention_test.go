package pm_test

import (
	"context"
	"strings"
	"sync"
	"testing"

	"cadora/internal/model"
	"cadora/internal/pm"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// mentionRecorder counts PM's model calls and keeps what they were sent.
type mentionRecorder struct {
	provider.Mock
	mu    sync.Mutex
	calls int
	sent  []string
}

func (r *mentionRecorder) Chat(ctx context.Context, req provider.Request) (provider.Response, error) {
	r.mu.Lock()
	r.calls++
	for _, m := range req.Messages {
		r.sent = append(r.sent, m.Content)
	}
	r.mu.Unlock()
	return r.Mock.Chat(ctx, req)
}

func (r *mentionRecorder) reset() {
	r.mu.Lock()
	r.calls, r.sent = 0, nil
	r.mu.Unlock()
}

// onDutyBot adds a bot of role bound to a space whose Claude engine is available.
func onDutyBot(t *testing.T, st *store.Store, role, name string, features ...string) (*model.Bot, string) {
	t.Helper()
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "space-"+name, 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: features})
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", sp)
	b, err := st.AddBoundBot("demo", role, name, sp, "claude")
	if err != nil {
		t.Fatal(err)
	}
	return b, sp
}

func mention(t *testing.T, st *store.Store, a *pm.Agent, text, to, replyTo string) *model.Message {
	t.Helper()
	m, err := st.PostUserIntent("group:demo", text, to, nil, replyTo, store.MentionIntent)
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(m)
	a.Wait()
	return m
}

func groupTexts(st *store.Store) string {
	ms, _ := st.Messages("group:demo")
	var b strings.Builder
	for _, m := range ms {
		t, _ := m.Body["text"].(string)
		b.WriteString(m.Author + ":" + m.Kind + ":" + t + "\n")
	}
	return b.String()
}

func acksOf(st *store.Store, id string) []model.Message {
	ms, _ := st.Messages("group:demo")
	var out []model.Message
	for _, m := range ms {
		if m.Body["ackOf"] == id {
			out = append(out, m)
		}
	}
	return out
}

// C1: an @ to the PM bot is a plain PM message: one PM turn answering in the group, no acknowledgement.
func TestMentionPMIsPlainMessage(t *testing.T) {
	rec := &mentionRecorder{}
	st, a := setup(t, rec)
	m := mention(t, st, a, "现在进度怎么样", "demo-pm", "")
	if rec.calls == 0 {
		t.Fatal("no PM turn")
	}
	got := groupTexts(st)
	if len(acksOf(st, m.ID)) != 0 || strings.Contains(got, "先记着") || strings.Contains(got, "已经转告") || strings.Contains(got, "没有转给它") {
		t.Fatalf("group = %s", got)
	}
	if r := last(st, "group:demo"); r["author"] != "pm" || r["kind"] != "text" {
		t.Fatalf("reply = %v\n%s", r, got)
	}
}

// C2, C6: an @ to another bot on duty is acknowledged by that bot only, once, and never reaches its task;
// PM's next turn sees both marked as not meant for it.
func TestMentionBotAcknowledges(t *testing.T) {
	rec := &mentionRecorder{}
	st, a := setup(t, rec)
	b, _ := onDutyBot(t, st, "dev", "浮标")
	task, err := st.CreateTask("demo", store.NewTask{Title: "改按钮", Bot: b.ID})
	if err != nil {
		t.Fatal(err)
	}
	m := mention(t, st, a, "按钮颜色再深一点", b.ID, "")
	if rec.calls != 0 {
		t.Fatalf("PM ran %d model calls", rec.calls)
	}
	acks := acksOf(st, m.ID)
	if len(acks) != 1 || acks[0].Author != "bot:"+b.ID || acks[0].Body["ack"] != true || acks[0].Body["replyToMessageId"] != m.ID {
		t.Fatalf("acks = %+v", acks)
	}
	a.Handle(m) // a repeated callback
	a.Wait()
	if n := len(acksOf(st, m.ID)); n != 1 {
		t.Fatalf("acks after retry = %d", n)
	}
	after, _ := st.Task(task.ID)
	if after.State != task.State || after.Brief != task.Brief || strings.Contains(after.Brief, "颜色") {
		t.Fatalf("task changed: %+v", after)
	}
	if got := groupTexts(st); strings.Contains(got, "已经转告") || strings.Contains(got, "作为") {
		t.Fatalf("group = %s", got)
	}

	say(t, st, a, "group:demo", "大家好", "")
	all := strings.Join(rec.sent, "\n")
	if !strings.Contains(all, "（这条是发给 @浮标 的，已由它回执，不是给你的请求）\n按钮颜色再深一点") ||
		!strings.Contains(all, "（这是 @浮标 对他一条 @ 消息的已读回执，不是给你的请求") {
		t.Fatalf("PM context misses the marks:\n%s", all)
	}
}

// C3: an @ to a bot that is not on duty is kept, and PM says why and that it was not passed on.
func TestMentionUnavailableBot(t *testing.T) {
	rec := &mentionRecorder{}
	st, a := setup(t, rec)
	st.UpdateBot("demo-dev-1", store.BotPatch{Enabled: ptr(false)})
	m := mention(t, st, a, "在吗", "demo-dev-1", "")
	if rec.calls != 0 {
		t.Fatalf("PM ran %d model calls", rec.calls)
	}
	acks := acksOf(st, m.ID)
	if len(acks) != 1 || acks[0].Author != "pm" || acks[0].Kind != "event" || acks[0].Body["unavailable"] != true {
		t.Fatalf("acks = %+v", acks)
	}
	if text, _ := acks[0].Body["text"].(string); !strings.Contains(text, "已停用") || !strings.Contains(text, "这条没有转给它") {
		t.Fatalf("notice = %q", text)
	}
	ms, _ := st.Messages("group:demo")
	if ms[0].ID != m.ID {
		t.Fatalf("mention not kept: %+v", ms[0])
	}
}

// C5: a note without intent to a bot with no task says plainly it was not passed on.
func TestNoteToIdleBotSaysNotPassedOn(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	say(t, st, a, "group:demo", "看下这个", "demo-dev-1")
	r := last(st, "group:demo")
	text, _ := r["text"].(string)
	if !strings.Contains(text, "没有转给它") || strings.Contains(text, "先记着") || r["to"] != "demo-dev-1" {
		t.Fatalf("reply = %v", r)
	}
}

// C7: quoting a plan card with an @ to its plan bot still files a plan reply, and only the bot answers.
func TestMentionPlanBotFilesPlanReply(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	bot, sp := onDutyBot(t, st, "plan", "方案", store.FeaturePlan)
	task := deliverTestPlan(t, st, sp, "迁移")
	ms, _ := st.Messages("group:demo")
	var card string
	for _, m := range ms {
		if m.Kind == "result" && m.Body["taskId"] == task {
			card = m.ID
		}
	}
	if card == "" {
		t.Fatal("missing plan card")
	}
	m := mention(t, st, a, "按分批来", bot.ID, card)
	if r := st.PlanReplyOf(m.ID); r == nil || r.TaskID != task || r.Version != 1 {
		t.Fatalf("plan reply = %+v", r)
	}
	acks := acksOf(st, m.ID)
	if len(acks) != 1 || acks[0].Author != "bot:"+bot.ID || acks[0].Body["taskId"] != task {
		t.Fatalf("acks = %+v", acks)
	}
	if text, _ := acks[0].Body["text"].(string); !strings.Contains(text, "已记为 "+task+" 方案 v1 的回复") {
		t.Fatalf("ack = %q", text)
	}
	if got := groupTexts(st); strings.Contains(got, "我把这条记为") {
		t.Fatalf("PM also filed it:\n%s", got)
	}
}

func ptr[T any](v T) *T { return &v }
