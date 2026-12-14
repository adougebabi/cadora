package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// T-240: a bot that runs out of quota in the middle of a run lets go of its slot at once. The quota event
// stops more work going to it and hands its tasks that have not started to another bot (C3); the quota stop
// the space reports right after frees the slot and leaves the started task waiting for quota, kept for its
// bot with its branch (C1, C2). When the quota is back the task is queued again for the same bot, and the
// run another bot started meanwhile goes on (C4).
func TestQuotaEventReleasesSlot(t *testing.T) {
	s, c, sp, codex := poolSetup(t)
	started, err := s.CreateTask("demo", store.NewTask{Title: "half done", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != started.ID {
		t.Fatalf("first run: %v %+v", err, run)
	}
	fresh, _ := s.CreateTask("demo", store.NewTask{Title: "not started", Bot: "demo-dev-1"})
	c.add(20 * time.Minute)
	reset := c.t.Add(3 * time.Hour).UnixMilli()

	// The quota event: the not-started task goes to Codex-1 at once, while the space saves the progress.
	cancel, err := s.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "quota", Text: `{"type":"rate_limit_event","status":"rejected"}`, ResetAt: reset}})
	if err != nil || cancel {
		t.Fatalf("quota event: %v cancel=%v", err, cancel)
	}
	if got, _ := s.Task(fresh.ID); got.BotID != codex || got.State != "ready" {
		t.Fatalf("not-started task not handed over at the quota event: bot=%s state=%s", got.BotID, got.State)
	}
	if len(handOverLines(t, s, fresh.ID)) != 1 {
		t.Fatal("the bot that ran out does not say it handed the task over")
	}
	// A repeat of the event changes nothing.
	if _, err := s.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "quota", Text: "again", ResetAt: reset}}); err != nil {
		t.Fatal(err)
	}

	// The quota stop with the progress pushed to the task branch frees the slot.
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit", ResetAt: reset, Commits: 1, Pushed: true, FilesChanged: 2,
		BranchFiles: []string{"a.go", "b.go"}}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(started.ID)
	if got.State != "parked" || got.BotID != "demo-dev-1" || got.QueueWait != "quota" || !strings.Contains(got.ParkedReason, "已开工") {
		t.Fatalf("started task: state=%s bot=%s wait=%s reason=%q", got.State, got.BotID, got.QueueWait, got.ParkedReason)
	}
	if got.Branch == "" {
		t.Fatal("the started task lost its branch")
	}
	runs, _ := s.Runs(started.ID)
	for _, r := range runs {
		if r.State == "running" || r.State == "queued" {
			t.Fatalf("a task waiting for quota holds a slot or the queue: %+v", r)
		}
	}
	// The one slot is free: Codex-1 takes the handed-over task now.
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.TaskID != fresh.ID || next.Engine.Key != "codex" {
		t.Fatalf("slot not released for the stand-in: %v %+v", err, next)
	}

	// The quota comes back: the started task is queued for its own bot, the stand-in's run goes on.
	c.add(10 * time.Minute)
	if err := s.ResetQuota(sp, "Claude Code", "operator", 0); err != nil {
		t.Fatal(err)
	}
	if cancel, err := s.RunEvents(sp, next.RunID, nil); err != nil || cancel {
		t.Fatalf("the other bot's run was interrupted: %v cancel=%v", err, cancel)
	}
	got, _ = s.Task(started.ID)
	if got.State != "ready" || got.BotID != "demo-dev-1" {
		t.Fatalf("after reset: state=%s bot=%s", got.State, got.BotID)
	}
	if again, _ := s.NextRun(sp); again != nil {
		t.Fatalf("a run started over the slot limit: %+v", again)
	}
	if _, err := s.SetSlots(sp, 2); err != nil {
		t.Fatal(err)
	}
	again, err := s.NextRun(sp)
	if err != nil || again == nil || again.TaskID != started.ID || again.Engine.Key != "claude" {
		t.Fatalf("the started task should carry on with its own bot: %v %+v", err, again)
	}
}
