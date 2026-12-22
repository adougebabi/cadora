package store

import (
	"slices"
	"strings"
	"testing"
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
