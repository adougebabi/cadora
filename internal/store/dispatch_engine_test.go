package store

import (
	"strings"
	"testing"
)

func TestDispatchEngineSelect(t *testing.T) {
	s, first := schedSetup(t)
	bound := joinBindingSpace(t, s, "Codex workspace", "codex", "claude")
	bot, err := s.AddBoundBot("demo", "dev", "Developer", bound, "codex")
	if err != nil {
		t.Fatal(err)
	}
	fallback := "claude"
	if _, err := s.UpdateBot(bot.ID, BotPatch{Fallback: &fallback}); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE engine_accounts SET utilization=0.97 WHERE space_id=? AND engine='Codex'", bound)
	s.testExec(t, "UPDATE bots SET space_id=? WHERE id=?", first, bot.ID)
	task, err := s.CreateTask("demo", NewTask{Title: "Dispatch to bot", Bot: bot.ID})
	if err != nil || task.BotID != bot.ID || !task.BotPinned {
		t.Fatalf("dispatch to bot: %+v, %v", task, err)
	}
	if run, err := s.NextRun(first); err != nil || run != nil {
		t.Fatalf("space from bot activity claimed work: %+v, %v", run, err)
	}
	run := claimSlot(t, s, bound)
	if run.TaskID != task.ID || run.Engine.Key != "codex" {
		t.Fatalf("binding was ignored: %+v", run)
	}
	runs, err := s.Runs(task.ID)
	if err != nil || len(runs) != 1 || runs[0].SpaceID != bound || runs[0].BotID != bot.ID {
		t.Fatalf("recorded run: %+v, %v", runs, err)
	}
}

func TestDispatchEngineUnavailable(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		bound        bool
	}{
		{"paused account", "空间「VPS」的引擎「Claude Code」不可用：登录已过期", true},
		{"no binding", "该 bot 还没有绑定引擎（空间-引擎）", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, space := schedSetup(t, "medium")
			fallback := "script"
			if _, err := s.UpdateBot("demo-dev-1", BotPatch{Fallback: &fallback}); err != nil {
				t.Fatal(err)
			}
			if tc.bound {
				s.testExec(t, "UPDATE engine_accounts SET state='limited', limit_reason='登录已过期' WHERE space_id=? AND engine='Claude Code'", space)
			} else {
				s.testExec(t, "UPDATE bots SET engine_space_id='' WHERE id='demo-dev-1'")
			}
			// Also exercise a previously started phase that already has a retry queued.
			s.testExec(t, "UPDATE tasks SET state='developing' WHERE id='T-1'")
			for range 2 {
				if run, err := s.NextRun(space); run != nil || err != nil {
					t.Fatalf("claimed unavailable binding: %+v, %v", run, err)
				}
			}
			task, err := s.Task("T-1")
			if err != nil || task.State != "ready" || task.ParkedReason != tc.reason {
				t.Fatalf("returned task: %+v, %v", task, err)
			}
			run := assertDispatchQueued(t, s, task.ID)
			var notices int
			err = s.db.QueryRow(`SELECT COUNT(*) FROM messages
				WHERE conversation_id='group:demo' AND json_extract(body,'$.taskId')=?
				AND json_extract(body,'$.detail')=?`, task.ID, tc.reason).Scan(&notices)
			if err != nil || notices != 1 {
				t.Fatalf("got %d dispatch failure messages, want one: %v", notices, err)
			}
			if tc.bound {
				s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE space_id=? AND engine='Claude Code'", space)
			} else {
				s.testExec(t, "UPDATE bots SET engine_space_id=? WHERE id='demo-dev-1'", space)
			}
			if got := claimSlot(t, s, space); got.RunID != run || got.Engine.Key != "claude" {
				t.Fatalf("retry did not reuse queued run and binding: %+v", got)
			}
		})
	}
}

func TestDispatchEngineSpaceIsolation(t *testing.T) {
	s, healthy := schedSetup(t)
	bound := joinBindingSpace(t, s, "Bound workspace", "codex")
	bot, err := s.AddBoundBot("demo", "dev", "Isolated bot", bound, "claude")
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", NewTask{Title: "Stay in bound space", Bot: bot.ID})
	if err != nil {
		t.Fatal(err)
	}
	for _, space := range []string{healthy, bound, healthy} {
		if run, err := s.NextRun(space); run != nil || err != nil {
			t.Fatalf("%s claimed isolated bot: %+v, %v", space, run, err)
		}
	}
	got, err := s.Task(task.ID)
	if err != nil || got.State != "ready" || !strings.Contains(got.Waiting, "空间「Bound workspace」的引擎「Claude Code」不可用：空间未报告此引擎可用") {
		t.Fatalf("missing reason from the bound space: %+v, %v", got, err)
	}
	assertDispatchQueued(t, s, task.ID)
}

func assertDispatchQueued(t *testing.T, s *Store, taskID string) string {
	t.Helper()
	runs, err := s.Runs(taskID)
	if err != nil || len(runs) != 1 || runs[0].State != "queued" || runs[0].SpaceID != "" {
		t.Fatalf("expected one queued run without a space claim: %+v, %v", runs, err)
	}
	return runs[0].ID
}
