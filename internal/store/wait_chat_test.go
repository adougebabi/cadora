package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

func waitEvents(t *testing.T, s *store.Store, task, part string) []model.Message {
	t.Helper()
	all, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var found []model.Message
	for _, m := range all {
		if m.Kind == "event" && m.Body["taskId"] == task && strings.Contains(msgText(m), part) {
			if m.Body["speaker"] == nil || m.Body["refs"] == nil || !strings.Contains(msgText(m), "我") {
				t.Fatalf("missing group voice: %+v", m)
			}
			found = append(found, m)
		}
	}
	return found
}

func TestWaitChatSlotsAndDependency(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	create := func(title string, deps ...string) string {
		task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1", Deps: deps})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	a := create("running")
	if r, err := s.NextRun(sp); err != nil || r == nil || r.TaskID != a {
		t.Fatal(r, err)
	}
	b := create("slot")
	d := create("dependent", a)
	for i := 0; i < 2; i++ {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	for task, part := range map[string]string{b: "槽位已满", d: "依赖"} {
		events := waitEvents(t, s, task, part)
		if len(events) != 1 || events[0].Author != "pm" || !strings.Contains(msgText(events[0]), a) || !strings.Contains(msgText(events[0]), "2 次") {
			t.Fatalf("%s: %+v", task, events)
		}
	}
	if _, err := s.SetSlots(sp, 2); err != nil {
		t.Fatal(err)
	}
	if r, err := s.NextRun(sp); err != nil || r == nil || r.TaskID != b {
		t.Fatal(r, err)
	}
	if got := waitEvents(t, s, b, "已继续"); len(got) != 1 || got[0].Author != "pm" {
		t.Fatal(got)
	}
	if got := waitEvents(t, s, d, "已继续"); len(got) != 0 {
		t.Fatal(got)
	}
}

func TestWaitChatLimitResetAndDispatch(t *testing.T) {
	for _, source := range []string{"429", "engine"} {
		t.Run(source, func(t *testing.T) {
			s, c, sp, _ := spaceSetup(t)
			s.AssignSpace("demo", sp)
			task, err := s.CreateTask("demo", store.NewTask{Title: "limited", Bot: "demo-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			run, err := s.NextRun(sp)
			if err != nil || run == nil {
				t.Fatal(err)
			}
			reset := c.t.Add(-time.Minute).UnixMilli()
			why, when := "额度用尽", "恢复可用"
			if source == "429" {
				reset = c.t.Add(20 * time.Minute).UnixMilli()
				why, when = "限流", "12:20"
			}
			if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", ResetAt: reset, Quota: &engine.QuotaReport{Source: source, Raw: "raw evidence"}}); err != nil {
				t.Fatal(err)
			}
			events := waitEvents(t, s, task.ID, why)
			if len(events) != 1 || events[0].Author != "bot:demo-dev-1" || !strings.Contains(msgText(events[0]), when) || strings.Contains(msgText(events[0]), "13:00") || !strings.Contains(msgDetail(events[0]), "raw evidence") {
				t.Fatal(events)
			}
			if err := s.ResetQuota(sp, "Claude Code", "alice", 0); err != nil {
				t.Fatal(err)
			}
			if got := waitEvents(t, s, task.ID, "已继续"); len(got) != 0 {
				t.Fatal(got)
			}
			if r, err := s.NextRun(sp); err != nil || r == nil || r.TaskID != task.ID {
				t.Fatal(r, err)
			}
			if got := waitEvents(t, s, task.ID, "已继续"); len(got) != 1 || got[0].Author != events[0].Author {
				t.Fatal(got)
			}
		})
	}
}

func TestWaitChatQueuedQuotaDoesNotPromiseLocalRetry(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.CreateTask("demo", store.NewTask{Title: "first", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(err)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit"}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "queued", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	events := waitEvents(t, s, task.ID, "额度用尽")
	if len(events) != 1 || !strings.Contains(msgText(events[0]), "恢复可用") || strings.Contains(msgText(events[0]), "13:00") || !strings.Contains(msgDetail(events[0]), "本地规则") {
		t.Fatal(events)
	}
}
