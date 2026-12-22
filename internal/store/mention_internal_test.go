package store

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"cadora/internal/model"
)

func candidateIDs(t *testing.T, s *Store, projectID string) []string {
	t.Helper()
	list, err := s.MentionCandidates(projectID)
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, c := range list {
		ids = append(ids, c.BotID)
	}
	return ids
}

func TestMentionCandidatesOnDuty(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	// PM first, the rest by position; the idle bots on duty are all listed, no other project's bots.
	want := []string{"demo-pm", "demo-dev-1", "demo-verify-1", "demo-design-1"}
	if got := candidateIDs(t, s, "demo"); !slices.Equal(got, want) {
		t.Fatalf("candidates = %v, want %v", got, want)
	}

	// Busy bots stay listed, with the task they are on.
	s.testExec(t, "UPDATE bots SET status='working', current_task_id='T-9', activity='写代码' WHERE id='demo-dev-1'")
	list, _ := s.MentionCandidates("demo")
	if c := list[1]; c.BotID != "demo-dev-1" || !c.Busy || c.TaskID != "T-9" || c.Activity != "写代码" || c.IsPM {
		t.Fatalf("busy bot = %+v", c)
	}
	if !list[0].IsPM || list[0].Busy {
		t.Fatalf("pm = %+v", list[0])
	}

	// Moving the PM to the end of the team still lists it first.
	s.testExec(t, "UPDATE bots SET position=99 WHERE id='demo-pm'")
	if got := candidateIDs(t, s, "demo"); got[0] != "demo-pm" {
		t.Fatalf("pm not first: %v", got)
	}

	// Disabled, deleted and unbound bots drop out; a disabled PM too.
	s.testExec(t, "UPDATE bots SET enabled=0 WHERE id='demo-design-1'")
	s.testExec(t, "UPDATE bots SET deleted=1 WHERE id='demo-verify-1'")
	s.testExec(t, "UPDATE bots SET engine_space_id=NULL WHERE id='demo-dev-1'")
	if got := candidateIDs(t, s, "demo"); !slices.Equal(got, []string{"demo-pm"}) {
		t.Fatalf("after disable/delete/unbind = %v", got)
	}
	s.testExec(t, "UPDATE bots SET enabled=0 WHERE id='demo-pm'")
	if got := candidateIDs(t, s, "demo"); len(got) != 0 {
		t.Fatalf("disabled pm listed: %v", got)
	}

	if _, err := s.MentionCandidates("nope"); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("missing project = %v", err)
	}
}

func TestMentionCandidatesUnavailableEngine(t *testing.T) {
	s, sp := schedSetup(t)

	// The engine paused for this bot only: the bot drops out, the others stay.
	s.testExec(t, "UPDATE engine_accounts SET state='limited', limit_reason='额度窗口用完', limit_bot='demo-dev-1' WHERE space_id=? AND engine='Claude Code'", sp)
	if got := candidateIDs(t, s, "demo"); !slices.Equal(got, []string{"demo-pm", "demo-verify-1", "demo-design-1"}) {
		t.Fatalf("limited for dev-1 = %v", got)
	}
	ok, reason := mentionTarget(s.db, "demo", "demo-dev-1")
	if ok || !strings.Contains(reason, "空间「VPS」") || !strings.Contains(reason, "Claude") || !strings.Contains(reason, "额度窗口用完") {
		t.Fatalf("limited reason = %v %q", ok, reason)
	}

	// The engine not reported by the space.
	s.testExec(t, "UPDATE engine_accounts SET state='missing', limit_bot='' WHERE space_id=? AND engine='Claude Code'", sp)
	if ok, reason := mentionTarget(s.db, "demo", "demo-design-1"); ok || !strings.Contains(reason, "空间未报告此引擎可用") {
		t.Fatalf("missing engine = %v %q", ok, reason)
	}

	// Space offline: every space-bound bot is out, with the same wording as dispatch; the PM stays.
	s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE space_id=?", sp)
	s.testExec(t, "UPDATE spaces SET state='offline' WHERE id=?", sp)
	if got := candidateIDs(t, s, "demo"); !slices.Equal(got, []string{"demo-pm"}) {
		t.Fatalf("offline = %v", got)
	}
	binding, _ := readDispatchBinding(s.db, "demo-dev-1")
	want := binding.unavailable(s.db, "demo-dev-1", "dev")
	if ok, reason := mentionTarget(s.db, "demo", "demo-dev-1"); ok || reason != want || !strings.Contains(reason, "空间「VPS」") || !strings.Contains(reason, dispatchSpaceOffline) {
		t.Fatalf("offline reason = %v %q, dispatch says %q", ok, reason, want)
	}
	if ok, reason := mentionTarget(s.db, "demo", "demo-pm"); !ok || reason != "" {
		t.Fatalf("pm = %v %q", ok, reason)
	}
}

func TestMentionTargetReasons(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if ok, reason := mentionTarget(s.db, "demo", "demo-dev-1"); !ok || reason != "" {
		t.Fatalf("available = %v %q", ok, reason)
	}
	// A command verifier needs no engine, as in dispatch.
	if ok, reason := mentionTarget(s.db, "demo", "demo-verify-1"); !ok || reason != "" {
		t.Fatalf("script verifier = %v %q", ok, reason)
	}
	cases := map[string]string{"other-pm": "不是本项目", "ghost": "不是本项目"}
	for bot, want := range cases {
		if ok, reason := mentionTarget(s.db, "demo", bot); ok || !strings.Contains(reason, want) {
			t.Fatalf("%s = %v %q", bot, ok, reason)
		}
	}
	s.testExec(t, "UPDATE bots SET enabled=0 WHERE id='demo-dev-1'")
	if ok, reason := mentionTarget(s.db, "demo", "demo-dev-1"); ok || reason != "bot 已停用" {
		t.Fatalf("disabled = %v %q", ok, reason)
	}
	s.testExec(t, "UPDATE bots SET deleted=1 WHERE id='demo-design-1'")
	if ok, reason := mentionTarget(s.db, "demo", "demo-design-1"); ok || reason != "bot 已删除" {
		t.Fatalf("deleted = %v %q", ok, reason)
	}
	s.testExec(t, "UPDATE bots SET engine_space_id=NULL WHERE id='demo-verify-1'")
	if ok, reason := mentionTarget(s.db, "demo", "demo-verify-1"); ok || reason != noDispatchBinding {
		t.Fatalf("unbound = %v %q", ok, reason)
	}
}

func TestIsPMBot(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for bot, want := range map[string]bool{"demo-pm": true, "demo-dev-1": false, "other-pm": false, "pm": false, "": false} {
		if got, err := s.IsPMBot("demo", bot); err != nil || got != want {
			t.Fatalf("IsPMBot(%q) = %v %v", bot, got, err)
		}
	}
	s.testExec(t, "UPDATE bots SET deleted=1 WHERE id='demo-pm'")
	if got, _ := s.IsPMBot("demo", "demo-pm"); got {
		t.Fatal("deleted pm still counts")
	}
}

func TestMentionAckTemplatesPromiseNothing(t *testing.T) {
	for _, text := range []string{MentionAckPlanReply, MentionAckPlanReplyPending, MentionAckBusy, MentionAckIdle} {
		for _, word := range []string{"已修改", "已开始", "这就去", "马上去", "立刻"} {
			if strings.Contains(text, word) {
				t.Fatalf("%q promises work (%s)", text, word)
			}
		}
		if !strings.HasPrefix(text, "收到") {
			t.Fatalf("%q", text)
		}
	}
}

// tableDigest is a cheap fingerprint of the rows of tasks, runs and run_steers.
func (s *Store) taskRunDigest(t *testing.T) string {
	t.Helper()
	var out []string
	for _, q := range []string{
		"SELECT COALESCE(group_concat(id||state||brief||updated, '|'),'') FROM tasks",
		"SELECT COALESCE(group_concat(id||state, '|'),'') FROM runs",
		"SELECT COUNT(*) FROM run_steers",
	} {
		var v string
		if err := s.db.QueryRow(q).Scan(&v); err != nil {
			t.Fatal(err)
		}
		out = append(out, v)
	}
	return strings.Join(out, "\n")
}

func TestPostMentionValidation(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE bots SET deleted=1 WHERE id='demo-verify-1'")
	count := func() int {
		var n int
		s.db.QueryRow("SELECT COUNT(*) FROM messages WHERE author='user'").Scan(&n)
		return n
	}
	for name, c := range map[string]struct{ conv, to, intent string }{
		"pm chat":       {"pm:demo", "demo-dev-1", MentionIntent},
		"inbox":         {"inbox", "demo-dev-1", MentionIntent},
		"no to":         {"group:demo", "", MentionIntent},
		"other project": {"group:demo", "other-dev-1", MentionIntent},
		"missing bot":   {"group:demo", "nobody", MentionIntent},
		"deleted":       {"group:demo", "demo-verify-1", MentionIntent},
		"bad intent":    {"group:demo", "demo-dev-1", "steer"},
	} {
		before := count()
		_, err := s.PostUserIntent(c.conv, "看一下", c.to, nil, "", c.intent)
		var e *Error
		if !errors.As(err, &e) || e.Status != 400 || e.Code != "INVALID" {
			t.Errorf("%s: err = %v", name, err)
		}
		if count() != before {
			t.Errorf("%s: message stored", name)
		}
	}
	m, err := s.PostUserIntent("group:demo", "看一下", "demo-dev-1", nil, "", MentionIntent)
	if err != nil || m.Body["intent"] != MentionIntent || m.Body["to"] != "demo-dev-1" {
		t.Fatalf("mention = %+v %v", m, err)
	}
	// Without an intent a note to a bot is stored as before (the task page's 插话).
	if m, err := s.PostUserReply("group:demo", "插一句", "demo-dev-1", nil, ""); err != nil || m.Body["intent"] != nil {
		t.Fatalf("steer = %+v %v", m, err)
	}
}

func TestAckMention(t *testing.T) {
	s, sp := schedSetup(t, "medium")
	before := s.taskRunDigest(t)
	ack := func(text string) (*model.Message, *model.Message) {
		t.Helper()
		m, err := s.PostUserIntent("group:demo", text, "demo-dev-1", nil, "", MentionIntent)
		if err != nil {
			t.Fatal(err)
		}
		a, err := s.AckMention(m.ID)
		if err != nil || a == nil {
			t.Fatalf("ack = %+v %v", a, err)
		}
		return m, a
	}

	// Idle and on duty: the bot itself acknowledges, quoting the message.
	m, a := ack("你好")
	if a.Author != "bot:demo-dev-1" || a.Kind != "text" || a.Body["text"] != MentionAckIdle || a.Body["ackOf"] != m.ID ||
		a.Body["ack"] != true || a.Body["to"] != "user" || a.Body["replyToMessageId"] != m.ID {
		t.Fatalf("idle ack = %+v", a)
	}
	// Answered once only.
	if again, err := s.AckMention(m.ID); err != nil || again != nil {
		t.Fatalf("second ack = %+v %v", again, err)
	}
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM messages WHERE json_extract(body,'$.ackOf')=?", m.ID).Scan(&n)
	if n != 1 {
		t.Fatalf("acks = %d", n)
	}

	// Busy: names the task, and does not touch it.
	s.testExec(t, "UPDATE bots SET status='working', current_task_id='T-1' WHERE id='demo-dev-1'")
	if _, a = ack("顺便看下"); a.Body["text"] != strings.Replace(MentionAckBusy, "%s", "T-1", 1) {
		t.Fatalf("busy ack = %v", a.Body["text"])
	}
	s.testExec(t, "UPDATE bots SET status='idle', current_task_id='' WHERE id='demo-dev-1'")

	// Unavailable: PM says why and that nothing was passed on; the message stays.
	s.testExec(t, "UPDATE engine_accounts SET state='missing' WHERE space_id=? AND engine='Claude Code'", sp)
	m, a = ack("在吗")
	text, _ := a.Body["text"].(string)
	if a.Author != "pm" || a.Kind != "event" || a.Body["unavailable"] != true || a.Body["ackOf"] != m.ID ||
		a.Body["to"] != "demo-dev-1" || a.Body["detail"] == "" || a.Body["ack"] != nil ||
		!strings.Contains(text, "现在不可用") || !strings.Contains(text, "这条没有转给它") {
		t.Fatalf("unavailable = %+v", a)
	}
	if detail, _ := a.Body["detail"].(string); text != fmt.Sprintf(MentionUnavailable, "开发-1", detail, "") {
		t.Fatalf("unavailable text = %q (detail %q)", text, detail)
	}
	if kept := s.QuotedMessage(m.ID); kept == nil {
		t.Fatal("mention dropped")
	}

	// A plan reply: the acknowledgement says which plan, with the pending wording while it is rewritten.
	s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE space_id=? AND engine='Claude Code'", sp)
	m, err := s.PostUserIntent("group:demo", "按分批来", "demo-dev-1", nil, "", MentionIntent)
	if err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "INSERT INTO plans(task_id,version,content,created) VALUES('T-1',2,'{}',1)")
	s.testExec(t, "INSERT INTO plan_answers(task_id,version,text,message_id) VALUES('T-1',2,'按分批来',?)", m.ID)
	before = s.taskRunDigest(t)
	a, _ = s.AckMention(m.ID)
	if a.Body["text"] != strings.Replace(strings.Replace(MentionAckPlanReplyPending, "%s", "T-1", 1), "%d", "2", 1) ||
		a.Body["taskId"] != "T-1" || a.Body["planVersion"] != 2 {
		t.Fatalf("plan ack = %+v", a.Body)
	}

	// Not a mention, or to the PM: nothing to post.
	plain, _ := s.PostUserReply("group:demo", "插一句", "demo-dev-1", nil, "")
	pmMention, _ := s.PostUserIntent("group:demo", "PM 看下", "demo-pm", nil, "", MentionIntent)
	for _, id := range []string{plain.ID, pmMention.ID} {
		if a, err := s.AckMention(id); err != nil || a != nil {
			t.Fatalf("ack of %s = %+v %v", id, a, err)
		}
	}
	if after := s.taskRunDigest(t); after != before {
		t.Fatalf("tasks or runs changed:\n%s\n---\n%s", before, after)
	}
}

func TestAckMentionPlanReplyUnavailable(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	s.testExec(t, "UPDATE bots SET enabled=0 WHERE id='demo-dev-1'")
	m, _ := s.PostUserIntent("group:demo", "按分批来", "demo-dev-1", nil, "", MentionIntent)
	s.testExec(t, "INSERT INTO plans(task_id,version,content,created) VALUES('T-1',3,'{}',1)")
	s.testExec(t, "INSERT INTO plan_answers(task_id,version,text,message_id) VALUES('T-1',3,'按分批来',?)", m.ID)
	a, err := s.AckMention(m.ID)
	if err != nil {
		t.Fatal(err)
	}
	text, _ := a.Body["text"].(string)
	if want := fmt.Sprintf(MentionUnavailable, "开发-1", "bot 已停用", "这条已记为 T-1 方案 v3 的回复，仍会在「按答复完善方案」时带上；"); text != want {
		t.Fatalf("text = %q, want %q", text, want)
	}
	if a.Author != "pm" || a.Body["detail"] != "bot 已停用" || !strings.Contains(text, "已停用") || !strings.Contains(text, "已记为 T-1 方案 v3 的回复") {
		t.Fatalf("unavailable plan reply = %+v", a.Body)
	}
}

// The acknowledgements only say the message was seen: no promise of work.
func TestMentionAckWording(t *testing.T) {
	for _, text := range []string{MentionAckPlanReply, MentionAckPlanReplyPending, MentionAckBusy, MentionAckIdle} {
		for _, w := range []string{"已修改", "已开始", "这就去", "马上去", "我来改"} {
			if strings.Contains(text, w) {
				t.Errorf("%q promises work (%s)", text, w)
			}
		}
	}
}
