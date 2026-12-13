package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// poolSetup: a space with Claude Code and Codex, and a second dev bot on Codex.
func poolSetup(t *testing.T) (*store.Store, *clock, string, string) {
	t.Helper()
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.Hello(sp, "dev", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "codex", "script"}}, nil); err != nil {
		t.Fatal(err)
	}
	codex, err := s.AddBot("demo", "dev", "Codex-1", "codex")
	if err != nil {
		t.Fatal(err)
	}
	return s, c, sp, codex.ID
}

// A pool task goes to a bot that can run it: when the first bot's engine is out, another bot takes it.
func TestPoolHandsWorkToAnotherEngine(t *testing.T) {
	s, _, sp, codex := poolSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Pool: true})
	run, _ := s.NextRun(sp)
	if run == nil || run.Engine.Key != "claude" {
		t.Fatalf("first choice first: %+v", run)
	}
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit"})
	got, _ := s.Task(task.ID)
	if got.State != "ready" {
		t.Fatalf("a pool task out of quota goes back to the queue: %s %s", got.State, got.ParkedReason)
	}
	run, _ = s.NextRun(sp)
	if run == nil || run.TaskID != task.ID || run.Engine.Key != "codex" {
		t.Fatalf("another bot should take it: %+v", run)
	}
	if got, _ := s.Task(task.ID); got.BotID != codex {
		t.Fatalf("task bot = %s", got.BotID)
	}

	messages, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, m := range messages {
		if m.Kind == "dispatch" && m.Body["taskId"] == task.ID {
			found = m.Body["to"] == "demo-dev-1" && m.Body["reassignedTo"] == codex
		}
	}
	if !found {
		t.Fatalf("missing pool handoff on dispatch: %+v", messages)
	}

	// A pinned task created meanwhile is not taken by the pool: it waits until the sweep hands it over
	// (it has not started, see TestQuotaHandsOverTaskNotStarted).
	pinned, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1"})
	if got := waiting(t, s, pinned.ID); !strings.Contains(got, "额度用尽") {
		t.Fatalf("pinned waiting = %q", got)
	}
}

// Bots take the sizes they are set to: a large task skips a bot that only takes small ones.
func TestPoolFollowsLevels(t *testing.T) {
	s, _, sp, codex := poolSetup(t)
	small := []string{"small"}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Levels: &small}); err != nil {
		t.Fatal(err)
	}
	if b, _ := s.Bot("demo-dev-1"); len(b.Levels) != 1 || b.Levels[0] != "small" {
		t.Fatalf("levels = %v", b.Levels)
	}
	bad := []string{"huge"}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Levels: &bad}); err == nil {
		t.Fatal("unknown level accepted")
	}
	big, _ := s.CreateTask("demo", store.NewTask{Title: "Big", Bot: "demo-dev-1", Pool: true, Size: "large"})
	run, _ := s.NextRun(sp)
	if run == nil || run.TaskID != big.ID || run.Engine.Key != "codex" {
		t.Fatalf("the large task should go to the codex bot: %+v", run)
	}
	if got, _ := s.Task(big.ID); got.BotID != codex {
		t.Fatalf("bot = %s", got.BotID)
	}
	// Nobody takes medium tasks once both are limited to other sizes.
	s.UpdateBot(codex, store.BotPatch{Levels: &small})
	mid, _ := s.CreateTask("demo", store.NewTask{Title: "Mid", Bot: "demo-dev-1", Pool: true, Size: "medium"})
	if got := waiting(t, s, mid.ID); !strings.Contains(got, "没有接这个难度的 bot") {
		t.Fatalf("waiting = %q", got)
	}
}

// An engine that keeps failing at once (signed out, out of quota without saying so) is paused like an
// exhausted one, and the task is queued again without counting a rework.
func TestEngineThatKeepsFailingIsPaused(t *testing.T) {
	s, c, sp, _ := poolSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Pool: true})
	run, _ := s.NextRun(sp)
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "error: not logged in"})
	run, _ = s.NextRun(sp)
	if run == nil || run.Engine.Key != "claude" {
		t.Fatalf("one quick failure is not enough: %+v", run)
	}
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "error: not logged in"})
	got, _ := s.Task(task.ID)
	if got.ReworkCount != 1 || !strings.Contains(got.ParkedReason, "很快就失败") {
		t.Fatalf("second quick failure: rework=%d reason=%q", got.ReworkCount, got.ParkedReason)
	}
	list, _ := s.Spaces()
	for _, e := range list[0].Engines {
		if e.Name == "Claude Code" && e.State != "limited" {
			t.Fatalf("Claude Code not paused: %+v", e)
		}
	}
	run, _ = s.NextRun(sp)
	if run == nil || run.Engine.Key != "codex" {
		t.Fatalf("the other bot should take over: %+v", run)
	}
	// Work that got somewhere resets the count.
	c.add(10 * time.Minute)
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Commits: 1, FilesChanged: 1})
}

// The person (or PM) can move a task to another bot; a running run is stopped and queued for the new bot.
func TestReassignTask(t *testing.T) {
	s, _, sp, codex := poolSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	got, err := s.ReassignTask(task.ID, codex)
	if err != nil || got.BotID != codex || !got.BotPinned || got.State != "ready" {
		t.Fatalf("reassign: %v %+v", err, got)
	}
	if cancel, _ := s.RunEvents(sp, run.RunID, nil); !cancel {
		t.Fatal("the old run is not stopped")
	}
	next, _ := s.NextRun(sp)
	if next == nil || next.TaskID != task.ID || next.Engine.Key != "codex" {
		t.Fatalf("new bot's run: %+v", next)
	}
	if _, err := s.ReassignTask(task.ID, "demo-verify-1"); err == nil {
		t.Fatal("a verify bot cannot take a dev task")
	}
	auto := "auto"
	if got, err := s.UpdateTask(task.ID, store.TaskPatch{BotID: &auto}); err != nil || got.BotPinned {
		t.Fatalf("back to the pool: %v %+v", err, got)
	}
}
