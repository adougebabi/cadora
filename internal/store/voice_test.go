package store_test

import (
	"fmt"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// Group lines read as a conversation (rule web-copy-chat-speaker-voice): each has a speaker with id, name and
// avatar, says one first-person sentence, @s the bot it hands work to and folds long content away.
func TestGroupLinesHaveSpeakersMentionsAndDetail(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, err := s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	longLog := strings.Repeat("grep: no match\n", 20)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "greet", Status: "fail", Summary: "no greeting", Output: longLog, Criteria: []string{"C1"}}}}); err != nil {
		t.Fatal(err)
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var dispatch, toVerify, backToDev bool
	for _, m := range msgs {
		sp, _ := m.Body["speaker"].(map[string]any)
		if sp == nil || sp["id"] == "" || sp["name"] == "" {
			t.Fatalf("no speaker: %+v", m)
		}
		if sp["kind"] == "bot" && sp["avatar"] == nil {
			t.Fatalf("bot speaker without avatar: %+v", sp)
		}
		text := fmt.Sprint(m.Body["text"])
		if m.Kind == "event" {
			for _, bad := range []string{"你选择了", "已重新排队", "\n"} {
				if strings.Contains(text, bad) {
					t.Fatalf("log-style line %q", text)
				}
			}
		}
		mentions := fmt.Sprint(m.Body["mentions"])
		switch {
		case m.Kind == "dispatch" && strings.Contains(mentions, "demo-dev-1") && strings.Contains(mentions, "开发-1"):
			dispatch = true
		case m.Author == "bot:demo-dev-1" && m.Kind == "event" && strings.Contains(mentions, "demo-verify-1") && strings.Contains(mentions, "验收-1"):
			toVerify = strings.HasPrefix(text, task.ID+" 写完了")
		case m.Author == "bot:demo-verify-1" && m.Kind == "event" && strings.Contains(mentions, "demo-dev-1"):
			backToDev = strings.Contains(text, "没过") && strings.Contains(fmt.Sprint(m.Body["detail"]), "no greeting")
		}
		if refs := fmt.Sprint(m.Body["refs"]); m.Body["taskId"] == task.ID && !strings.Contains(refs, task.ID) {
			t.Fatalf("refs miss the task: %+v", m.Body)
		}
	}
	if !dispatch || !toVerify || !backToDev {
		t.Fatalf("handoffs: dispatch=%t toVerify=%t backToDev=%t", dispatch, toVerify, backToDev)
	}
}

// What the person does on the board shows as their own line in the group.
func TestUserActionsAreTheirOwnLines(t *testing.T) {
	s, _, _, codex := poolSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	last := func(author string) model.Message {
		t.Helper()
		msgs, _ := s.Messages("group:demo")
		for i := len(msgs) - 1; i >= 0; i-- {
			if msgs[i].Author == author {
				return msgs[i]
			}
		}
		t.Fatalf("no line by %s", author)
		return model.Message{}
	}
	for _, c := range []struct{ action, want string }{
		{"pause", task.ID + " 先暂停一下"},
		{"resume", task.ID + " 继续做吧"},
		{"retry", task.ID + " 任务重试吧"},
	} {
		if _, err := s.TaskAction(task.ID, c.action); err != nil {
			t.Fatalf("%s: %v", c.action, err)
		}
		m := last("user")
		if m.Body["text"] != c.want || m.Body["speaker"].(map[string]any)["kind"] != "user" {
			t.Fatalf("%s: %+v", c.action, m.Body)
		}
		if reply := last("pm"); strings.Contains(fmt.Sprint(reply.Body["text"]), "重新排队") {
			t.Fatalf("PM reply %q", reply.Body["text"])
		}
	}
	if _, err := s.UpdateTask(task.ID, store.TaskPatch{BotID: &codex}); err != nil {
		t.Fatal(err)
	}
	if m := last("user"); !strings.Contains(fmt.Sprint(m.Body["text"]), "改派给你") || !strings.Contains(fmt.Sprint(m.Body["mentions"]), codex) {
		t.Fatalf("reassign: %+v", m.Body)
	}
	// PM acting for the person is PM's line, not the person's.
	before := last("user").ID
	if _, err := s.TaskActionAs(task.ID, "pause", "pm"); err != nil {
		t.Fatal(err)
	}
	if last("user").ID != before {
		t.Fatal("PM's action was written as the person's line")
	}
}
