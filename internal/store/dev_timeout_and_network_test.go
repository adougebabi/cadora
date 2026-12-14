package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// T-241 C1: dev timeout defaults to 60 minutes, is configurable per project, and a timed-out dev run
// releases its slot, preserves branch/progress, and requeues without incrementing rework or switching bot.
func TestDevTimeoutConfigAndRequeue(t *testing.T) {
	s, c, sp, codex := poolSetup(t)
	if _, err := s.SetSlots(sp, 1); err != nil {
		t.Fatal(err)
	}

	// Default timeout is 60 minutes regardless of size (small/medium/large).
	p, err := s.Project("demo")
	if err != nil {
		t.Fatal(err)
	}
	if got := p.Settings.EffectiveDevTimeoutMinutes(); got != 60 {
		t.Fatalf("default EffectiveDevTimeoutMinutes = %d, want 60", got)
	}

	// Validation of devTimeoutMinutes setting.
	for _, bad := range []string{`{"devTimeoutMinutes":-1}`, `{"devTimeoutMinutes":999}`} {
		if _, err := s.SaveSettings("demo", json.RawMessage(bad)); err == nil {
			t.Fatalf("expected invalid devTimeoutMinutes to fail: %s", bad)
		}
	}
	p, err = s.SaveSettings("demo", json.RawMessage(`{"devTimeoutMinutes":45}`))
	if err != nil || p.Settings.DevTimeoutMinutes != 45 || p.Settings.EffectiveDevTimeoutMinutes() != 45 {
		t.Fatalf("save devTimeoutMinutes=45: %+v %v", p, err)
	}

	task1, err := s.CreateTask("demo", store.NewTask{Title: "long task", Bot: "demo-dev-1", Size: "large"})
	if err != nil {
		t.Fatal(err)
	}
	task2, err := s.CreateTask("demo", store.NewTask{Title: "waiting task", Bot: codex})
	if err != nil {
		t.Fatal(err)
	}

	run1, err := s.NextRun(sp)
	if err != nil || run1 == nil || run1.TaskID != task1.ID {
		t.Fatalf("first run: %+v %v", run1, err)
	}
	if run1.Engine.MaxMinutes != 45 {
		t.Fatalf("dev run MaxMinutes = %d, want 45", run1.Engine.MaxMinutes)
	}

	// Advance past the 45-minute timeout and report TimedOut with saved progress.
	c.add(45 * time.Minute)
	if err := s.FinishRun(sp, run1.RunID, store.RunResult{
		Outcome:      "failed",
		TimedOut:     true,
		Summary:      "单次开发超过 45 分钟，已停止并保留已有进度，释放槽位重新排队",
		Commits:      2,
		Pushed:       true,
		FilesChanged: 2,
		HeadSHA:      "111122223333",
		BranchFiles:  []string{"internal/a.go", "internal/b.go"},
	}); err != nil {
		t.Fatal(err)
	}

	// Slot is released immediately.
	spaces, err := s.Spaces()
	if err != nil || spaces[0].SlotsUsed != 0 || len(spaces[0].Running) != 0 {
		t.Fatalf("slot not freed after timeout: %+v %v", spaces, err)
	}

	// Task is requeued with branch & progress preserved, rework count untouched, same bot.
	got1, err := s.Task(task1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got1.State != "ready" || got1.ReworkCount != 0 || got1.BotID != "demo-dev-1" || got1.Branch != task1.Branch {
		t.Fatalf("timed-out task state unexpected: %+v", got1)
	}
	runs, err := s.Runs(task1.ID)
	if err != nil {
		t.Fatal(err)
	}
	var hasQueued bool
	for _, r := range runs {
		if r.State == "running" {
			t.Fatalf("timed-out task still holds a running run: %+v", r)
		}
		if r.State == "queued" {
			hasQueued = true
		}
	}
	if !hasQueued {
		t.Fatalf("timed-out task was not requeued: %+v", runs)
	}

	// First-person bot message posted in group chat.
	msgs, _ := s.Messages("group:demo")
	var said bool
	for _, m := range msgs {
		if m.Author == "bot:demo-dev-1" {
			if txt, _ := m.Body["text"].(string); strings.Contains(txt, "超过了 45 分钟") && strings.Contains(txt, "释放槽位") {
				said = true
			}
		}
	}
	if !said {
		t.Fatalf("missing first-person timeout message in group chat")
	}

	// PM patrol must not flag a clean dev timeout requeue as a task failure.
	check, err := s.SelfCheck()
	if err != nil {
		t.Fatal(err)
	}
	if check != nil {
		for _, a := range check.Found {
			if a.TaskID == task1.ID && a.Kind == "task_failed" {
				t.Fatalf("clean dev timeout should not be flagged as task_failed: %+v", a)
			}
		}
	}

	// The freed slot is usable immediately (rotates to waiting bot or requeued task).
	next, err := s.NextRun(sp)
	if err != nil || next == nil {
		t.Fatalf("freed slot not dispatched: %+v %v", next, err)
	}
	if next.TaskID != task2.ID && next.TaskID != task1.ID {
		t.Fatalf("unexpected next task: %+v", next)
	}
	// Finish that run and make sure task1 gets its follow-up run on its original bot.
	if next.TaskID == task2.ID {
		if err := s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
			t.Fatal(err)
		}
		for {
			pick, err := s.NextRun(sp)
			if err != nil || pick == nil {
				t.Fatalf("expected task1 follow-up run, got %+v %v", pick, err)
			}
			if pick.TaskID == task1.ID {
				next = pick
				break
			}
			if err := s.FinishRun(sp, pick.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
				t.Fatal(err)
			}
		}
	}
	if next.Attempt != 1 || next.Engine.Key != "claude" {
		t.Fatalf("requeued dev run should keep attempt=1 and original engine: %+v", next)
	}
}

// T-241 C1 (sweep safety net): when a space fails to stop a dev run at the configured timeout, Sweep
// releases the slot after devTimeoutMinutes + RunOvertimeGrace (not after the old 120m large limit).
func TestDevTimeoutSweepHonorsConfiguredLimit(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"devTimeoutMinutes":30}`)); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "stuck dev", Bot: "demo-dev-1"})
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Engine.MaxMinutes != 30 {
		t.Fatalf("run: %+v %v", run, err)
	}
	keepAlive := func(d time.Duration) {
		for step := time.Minute; d > 0; d -= step {
			c.add(step)
			_, _ = s.RunEvents(sp, run.RunID, nil)
		}
	}
	keepAlive(30 * time.Minute)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if spaces, _ := s.Spaces(); len(spaces[0].Running) != 1 {
		t.Fatal("released before grace elapsed")
	}
	keepAlive(store.RunOvertimeGrace + time.Minute)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if spaces, _ := s.Spaces(); len(spaces[0].Running) != 0 || spaces[0].SlotsUsed != 0 {
		t.Fatalf("sweep did not release slot after configured 30m + grace: %+v", spaces[0].Running)
	}
	if next, _ := s.NextRun(sp); next == nil || next.TaskID != task.ID || next.RunID == run.RunID {
		t.Fatalf("task not requeued after sweep timeout: %+v", next)
	}
}

// T-241 C2: EAI_AGAIN and other network/DNS errors are treated as retryable transient errors:
// not recorded as task failure, do not consume rework/attempt/taskMaxRuns, do not switch bots (even for
// pool tasks), free the slot during backoff, and show a clear waiting explanation.
func TestNetworkDNSErrorNotFailureNoRetryCountNoBotSwitch(t *testing.T) {
	s, c, sp, codex := poolSetup(t)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"reworkCap":1,"taskMaxRuns":2}`)); err != nil {
		t.Fatal(err)
	}
	// Pool task (bot_pinned=0): would be eligible to switch to Codex if treated as a normal/engine failure.
	task, err := s.CreateTask("demo", store.NewTask{Title: "dns jitter", Bot: "demo-dev-1", Pool: true})
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.CreateTask("demo", store.NewTask{Title: "other work", Bot: codex})
	if err != nil {
		t.Fatal(err)
	}

	netErrors := []string{
		"API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)",
		"getaddrinfo ENOTFOUND api.anthropic.com",
		"TypeError: fetch failed",
	}
	for i, msg := range netErrors {
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.TaskID != task.ID {
			t.Fatalf("step %d: expected %s, got %+v %v", i, task.ID, run, err)
		}
		if run.Attempt != 1 || run.Engine.Key != "claude" {
			t.Fatalf("step %d: attempt or engine changed: %+v", i, run)
		}
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: msg}); err != nil {
			t.Fatal(err)
		}

		// Task stays ready (not failed/parked), rework count 0, same bot, clear waiting explanation.
		got, err := s.Task(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.State != "ready" || got.ReworkCount != 0 || got.BotID != "demo-dev-1" {
			t.Fatalf("step %d: task unexpectedly mutated: %+v", i, got)
		}
		if !strings.Contains(got.Waiting, "网络或 DNS 临时错误") || !strings.Contains(got.Waiting, "不计失败") {
			t.Fatalf("step %d: waiting explanation unclear: %q", i, got.Waiting)
		}

		// Run is marked transient, not failed.
		runs, _ := s.Runs(task.ID)
		for _, r := range runs {
			if r.ID == run.RunID && r.State != "transient" {
				t.Fatalf("step %d: run state = %s, want transient", i, r.State)
			}
		}

		// Sweep during backoff must NOT reassign to Codex or flag patrol retry/failure anomalies.
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
		got, _ = s.Task(task.ID)
		if got.BotID != "demo-dev-1" {
			t.Fatalf("step %d: Sweep switched bot from demo-dev-1 to %s", i, got.BotID)
		}
		check, err := s.SelfCheck()
		if err != nil {
			t.Fatal(err)
		}
		if check != nil {
			for _, a := range check.Found {
				if a.TaskID == task.ID && (a.Kind == "task_failed" || a.Kind == "retry_exceeded") {
					t.Fatalf("step %d: network error triggered patrol anomaly %+v", i, a)
				}
			}
		}

		// On the first backoff, verify the slot was released so another task can run immediately.
		if i == 0 {
			oRun, err := s.NextRun(sp)
			if err != nil || oRun == nil || oRun.TaskID != other.ID {
				t.Fatalf("slot not freed during network backoff: %+v %v", oRun, err)
			}
			if err := s.FinishRun(sp, oRun.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
				t.Fatal(err)
			}
			ver, _ := s.NextRun(sp)
			if ver != nil && ver.Kind == "verify" {
				_ = s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
			}
		}

		delay := 30 * time.Second << i
		c.add(delay)
	}

	// Even with taskMaxRuns=2 and reworkCap=1, 3 prior network/DNS errors did NOT exhaust either limit.
	finalRun, err := s.NextRun(sp)
	if err != nil || finalRun == nil || finalRun.TaskID != task.ID {
		t.Fatalf("expected recovery run after 3 transient errors, got %+v %v", finalRun, err)
	}
	if finalRun.Attempt != 1 || finalRun.Engine.Key != "claude" {
		t.Fatalf("recovery run switched bot or consumed attempt: %+v", finalRun)
	}
	if err := s.FinishRun(sp, finalRun.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "verifying" || got.ReworkCount != 0 || got.BotID != "demo-dev-1" {
		t.Fatalf("after recovery: %+v", got)
	}
}

// T-241 C3: real (non-network, non-timeout) failures still follow the existing rework cap and quick-failure
// reassignment rules and are NOT loosened by the network/DNS tolerance.
func TestRealFailuresStillFollowReworkAndReassignRules(t *testing.T) {
	t.Run("real dev failure counts rework and escalates at reworkCap", func(t *testing.T) {
		s, c, sp, _ := poolSetup(t)
		if _, err := s.SaveSettings("demo", json.RawMessage(`{"reworkCap":2}`)); err != nil {
			t.Fatal(err)
		}
		task, _ := s.CreateTask("demo", store.NewTask{Title: "compile bug", Bot: "demo-dev-1"})

		for i := 1; i <= 2; i++ {
			run, err := s.NextRun(sp)
			if err != nil || run == nil || run.TaskID != task.ID {
				t.Fatalf("round %d: %+v %v", i, run, err)
			}
			c.add(5 * time.Minute) // beyond QuickFailure so it is a genuine task failure
			if err := s.FinishRun(sp, run.RunID, store.RunResult{
				Outcome: "failed",
				Summary: "go test failed: undefined symbol foo",
				Commits: 1,
			}); err != nil {
				t.Fatal(err)
			}
			got, _ := s.Task(task.ID)
			if got.ReworkCount != i {
				t.Fatalf("round %d: ReworkCount = %d, want %d", i, got.ReworkCount, i)
			}
		}

		got, _ := s.Task(task.ID)
		if got.State != "parked" {
			t.Fatalf("at reworkCap expected parked, got %s", got.State)
		}
		ds, err := s.Decisions("open")
		if err != nil {
			t.Fatal(err)
		}
		var found bool
		for _, d := range ds {
			if d.TaskID == task.ID && d.Kind == "rework_cap" {
				found = true
			}
		}
		if !found {
			t.Fatalf("expected rework_cap decision, got %+v", ds)
		}
	})

	t.Run("repeated quick real failures still pause engine and hand pool task to another bot", func(t *testing.T) {
		s, c, sp, codex := poolSetup(t)
		task, _ := s.CreateTask("demo", store.NewTask{Title: "bad cli", Bot: "demo-dev-1", Pool: true})

		for i := 0; i < store.EngineFailsToPause; i++ {
			run, err := s.NextRun(sp)
			if err != nil || run == nil || run.TaskID != task.ID {
				t.Fatalf("quick fail %d: %+v %v", i, run, err)
			}
			c.add(10 * time.Second)
			if err := s.FinishRun(sp, run.RunID, store.RunResult{
				Outcome: "failed",
				Summary: "claude: exit status 2: unknown option --broken",
			}); err != nil {
				t.Fatal(err)
			}
		}

		// Claude is locally paused; the pool task is handed over to Codex on the next dispatch.
		next, err := s.NextRun(sp)
		if err != nil || next == nil || next.TaskID != task.ID || next.Engine.Key != "codex" {
			t.Fatalf("expected reassignment to codex after quick real failures, got %+v %v", next, err)
		}
		got, _ := s.Task(task.ID)
		if got.BotID != codex {
			t.Fatalf("task bot = %s, want %s", got.BotID, codex)
		}
	})
}
