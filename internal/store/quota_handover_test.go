package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// exhaustClaude runs one task of demo-dev-1 into a quota stop, so Claude Code is out on the space.
func exhaustClaude(t *testing.T, s *store.Store, c *clock, sp string, reset int64) *model.Task {
	t.Helper()
	trigger, err := s.CreateTask("demo", store.NewTask{Title: "trigger", Bot: "demo-dev-1", Priority: "high"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != trigger.ID {
		t.Fatalf("trigger run: %v %+v", err, run)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "You've hit your usage limit", ResetAt: reset}); err != nil {
		t.Fatal(err)
	}
	return trigger
}

func handOverLines(t *testing.T, s *store.Store, taskID string) []model.Message {
	t.Helper()
	ms, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Message
	for _, m := range ms {
		if m.Body["taskId"] == taskID && strings.Contains(msgText(m), "改派给") {
			out = append(out, m)
		}
	}
	return out
}

// T-158 C1/C2: a task not started yet, pinned to a bot that ran out of quota, goes to another bot that
// takes its size; the bot that ran out says so in the group, and the old run keeps why.
func TestQuotaHandsOverTaskNotStarted(t *testing.T) {
	s, c, sp, codex := poolSetup(t)
	waitingTask, err := s.CreateTask("demo", store.NewTask{Title: "pinned, not started", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	trigger := exhaustClaude(t, s, c, sp, c.t.Add(3*time.Hour).UnixMilli())

	for _, id := range []string{trigger.ID, waitingTask.ID} {
		got, _ := s.Task(id)
		if got.BotID != codex || got.State != "ready" {
			t.Fatalf("%s not handed over: bot=%s state=%s reason=%q", id, got.BotID, got.State, got.ParkedReason)
		}
		lines := handOverLines(t, s, id)
		if len(lines) != 1 {
			t.Fatalf("%s hand-over lines = %+v", id, lines)
		}
		m := lines[0]
		if m.Author != "bot:demo-dev-1" || !strings.HasPrefix(msgText(m), "我的 Claude Code 额度用完了") || !strings.Contains(msgText(m), "@Codex-1") {
			t.Fatalf("hand-over line: %s %q", m.Author, msgText(m))
		}
		if mentions, _ := m.Body["mentions"].([]any); len(mentions) != 1 {
			t.Fatalf("mentions = %+v", m.Body["mentions"])
		}
		if !strings.Contains(msgDetail(m), "判定依据") {
			t.Fatalf("detail = %q", msgDetail(m))
		}
		runs, _ := s.Runs(id)
		var record, queued bool
		for _, r := range runs {
			if r.State == "canceled" && strings.Contains(r.Summary, "改派给 Codex-1") && strings.Contains(r.Summary, "额度用完") {
				record = true
			}
			if r.State == "queued" && r.BotID == codex && strings.Contains(r.Summary, "由 ") {
				queued = true
			}
		}
		if !record || !queued {
			t.Fatalf("%s run records: %+v", id, runs)
		}
	}
	run, _ := s.NextRun(sp)
	if run == nil || run.Engine.Key != "codex" {
		t.Fatalf("the stand-in should run it: %+v", run)
	}
}

// T-158 C3: a task that already has a run of its own stays with its bot when that bot runs out of quota,
// pinned or in the pool, and says it waits for the quota.
func TestQuotaKeepsStartedTask(t *testing.T) {
	for _, pool := range []bool{false, true} {
		t.Run(map[bool]string{false: "pinned", true: "pool"}[pool], func(t *testing.T) {
			s, c, sp, codex := poolSetup(t)
			started, _ := s.CreateTask("demo", store.NewTask{Title: "started", Bot: "demo-dev-1", Pool: pool})
			run, _ := s.NextRun(sp)
			if run == nil || run.TaskID != started.ID {
				t.Fatalf("first run: %+v", run)
			}
			c.add(10 * time.Minute)
			if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "tests fail"}); err != nil {
				t.Fatal(err)
			}
			exhaustClaude(t, s, c, sp, c.t.Add(3*time.Hour).UnixMilli())
			if err := s.Sweep(); err != nil {
				t.Fatal(err)
			}
			got, _ := s.Task(started.ID)
			if got.BotID != "demo-dev-1" || len(handOverLines(t, s, started.ID)) != 0 {
				t.Fatalf("started task handed over: bot=%s", got.BotID)
			}
			if got.QueueWait != "quota" || !strings.Contains(got.Waiting, "已开工") || !strings.Contains(got.Waiting, "额度恢复后由") {
				t.Fatalf("waiting = %q (%s)", got.Waiting, got.QueueWait)
			}
			// The stand-in takes the trigger task, never the started one.
			for range 3 {
				next, _ := s.NextRun(sp)
				if next == nil {
					break
				}
				if next.TaskID == started.ID {
					t.Fatalf("started task dispatched to %s", next.Engine.Key)
				}
				c.add(10 * time.Minute)
				s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "failed", Summary: "x"})
			}
			if got, _ := s.Task(started.ID); got.BotID == codex {
				t.Fatal("started task moved to codex")
			}
		})
	}
}

// A run the engine stopped for quota while it was working is progress: the task stays parked on its bot.
func TestQuotaStopAfterWorkKeepsBot(t *testing.T) {
	s, c, sp, _ := poolSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "working", Bot: "demo-dev-1", Pool: true})
	run, _ := s.NextRun(sp)
	c.add(20 * time.Minute)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "limit", FilesChanged: 2}); err != nil {
		t.Fatal(err)
	}
	s.Sweep()
	got, _ := s.Task(task.ID)
	if got.State != "parked" || got.BotID != "demo-dev-1" || !strings.Contains(got.ParkedReason, "已开工") {
		t.Fatalf("state=%s bot=%s reason=%q", got.State, got.BotID, got.ParkedReason)
	}
}

// T-158 C4: with no bot that takes the size and can run, the task keeps waiting and says when the quota
// comes back, or that it waits for the quota when there is no reset time. Once a bot can take it, a
// task parked on the quota stop is handed over (T-128).
func TestQuotaNoStandInWaits(t *testing.T) {
	s, c, sp, codex := poolSetup(t)
	small := []string{"small"}
	if _, err := s.UpdateBot(codex, store.BotPatch{Levels: &small}); err != nil {
		t.Fatal(err)
	}
	trigger := exhaustClaude(t, s, c, sp, c.t.Add(3*time.Hour).UnixMilli())
	queued, _ := s.CreateTask("demo", store.NewTask{Title: "queued", Bot: "demo-dev-1"})
	s.Sweep()
	got, _ := s.Task(queued.ID)
	if got.BotID != "demo-dev-1" || got.QueueWait != "quota" || !strings.Contains(got.Waiting, "预计") || !strings.Contains(got.Waiting, "15:00") {
		t.Fatalf("with reset: bot=%s wait=%s %q", got.BotID, got.QueueWait, got.Waiting)
	}
	parked, _ := s.Task(trigger.ID)
	if parked.State != "parked" || parked.BotID != "demo-dev-1" || !strings.Contains(parked.ParkedReason, "重置") {
		t.Fatalf("trigger: %s %s %q", parked.State, parked.BotID, parked.ParkedReason)
	}

	// No reset time: it says it waits for the quota, not just "queued".
	s2, c2, sp2, codex2 := poolSetup(t)
	s2.UpdateBot(codex2, store.BotPatch{Levels: &small})
	exhaustClaude(t, s2, c2, sp2, 0)
	q2, _ := s2.CreateTask("demo", store.NewTask{Title: "queued", Bot: "demo-dev-1"})
	if got, _ := s2.Task(q2.ID); !strings.Contains(got.Waiting, "等额度恢复") {
		t.Fatalf("no reset: %q", got.Waiting)
	}
	ms, _ := s2.Messages("group:demo")
	var said bool
	for _, m := range ms {
		said = said || (m.Author == "bot:demo-dev-1" && strings.Contains(msgText(m), "等额度恢复"))
	}
	if !said {
		t.Fatal("the bot does not say it waits for the quota")
	}

	// A bot that takes the size shows up: the parked task that never started is handed over.
	medium := []string{"small", "medium"}
	s.UpdateBot(codex, store.BotPatch{Levels: &medium})
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{trigger.ID, queued.ID} {
		if got, _ := s.Task(id); got.BotID != codex || got.State != "ready" {
			t.Fatalf("%s after a stand-in appears: bot=%s state=%s", id, got.BotID, got.State)
		}
	}
}
