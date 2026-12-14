package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

// T-303: a dev bot out of quota on Claude Code stops only itself on that space; the design bot on the
// same engine and space keeps getting work, and the pause is probed every minute until it lifts.
func TestPauseOnlyStopsTheBotThatHitIt(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SetSlots(sp, 3); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"designMode":"prototype"}`)); err != nil {
		t.Fatal(err)
	}
	det := store.Detected{OS: "linux", CPUs: 4, Engines: []string{"claude", "script"}, Features: []string{store.FeatureProbe}}
	if _, err := s.Hello(sp, "test", det, nil); err != nil {
		t.Fatal(err)
	}

	// The dev bot's run hits the quota (no reset time reported).
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != a.ID {
		t.Fatalf("A should start: %+v %v", run, err)
	}
	q := &engine.QuotaReport{Source: "rate_limit_event", Raw: "usage limit reached"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit reached", Quota: q}); err != nil {
		t.Fatal(err)
	}

	// C4: a new task for the paused bot waits for quota, not in the plain queue, and says whom it pauses.
	b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1"})
	queue, err := s.Queue("demo")
	if err != nil {
		t.Fatal(err)
	}
	var seenB bool
	for _, e := range queue {
		if e.ID == b.ID {
			seenB = true
			if e.QueueWait != "quota" || e.QueueRank != 0 {
				t.Fatalf("B must wait for quota: %+v", e)
			}
			if !strings.Contains(e.Waiting, "只暂停 开发-1") || !strings.Contains(e.Waiting, "自动探测") {
				t.Fatalf("B's wait must name the paused bot and the probing: %s", e.Waiting)
			}
		}
	}
	if !seenB {
		t.Fatalf("B not in queue: %+v", queue)
	}

	// C1/C5: the design bot on the same engine and space keeps getting work.
	dev, err := s.CreateTask("demo", store.NewTask{Title: "New page", Bot: "demo-dev-1", Design: true})
	if err != nil || len(dev.Deps) != 1 {
		t.Fatalf("design in front: %+v %v", dev, err)
	}
	design, err := s.NextRun(sp)
	if err != nil || design == nil || design.Kind != "design" || design.TaskID != dev.Deps[0] {
		t.Fatalf("the design bot must still get work while only the dev bot is paused: %+v %v", design, err)
	}
	if next, _ := s.NextRun(sp); next != nil {
		t.Fatalf("the paused dev bot got work: %+v", next)
	}

	// C2: no probe before the interval; one after it, for the dev bot's engine, leased once.
	if reply, _ := s.Hello(sp, "test", det, nil); len(reply.Probes) != 0 {
		t.Fatalf("probe before the interval: %+v", reply.Probes)
	}
	c.add(store.ProbeInterval + time.Second)
	reply, err := s.Hello(sp, "test", det, nil)
	if err != nil || len(reply.Probes) != 1 {
		t.Fatalf("one probe due: %+v %v", reply.Probes, err)
	}
	p := reply.Probes[0]
	if p.Engine != "Claude Code" || p.Key != "claude" || p.BotID != "demo-dev-1" {
		t.Fatalf("probe: %+v", p)
	}
	if again, _ := s.Hello(sp, "test", det, nil); len(again.Probes) != 0 {
		t.Fatalf("a leased probe was handed out twice: %+v", again.Probes)
	}

	// C3: still limited — the pause stays, the next probe moves on, nothing piles up.
	before := messageCount(t, s)
	usageBefore := limitRows(t, s)
	if err := s.ReportProbe(sp, store.ProbeResult{BotID: p.BotID, Engine: p.Engine, QuotaHit: true, Summary: "still out"}); err != nil {
		t.Fatal(err)
	}
	eng := engineState(t, s, sp, "Claude Code")
	if eng.State != "limited" || eng.LimitBot != "demo-dev-1" || eng.ProbeAt != c.t.Add(store.ProbeInterval).UnixMilli() || !strings.Contains(eng.ProbeNote, "仍受限") {
		t.Fatalf("still limited after a failed probe: %+v", eng)
	}
	if eng.Until < c.t.Add(store.ProbeInterval).UnixMilli() {
		t.Fatalf("the retry time must stay past the next probe: %+v", eng)
	}
	if got := messageCount(t, s); got != before {
		t.Fatalf("a failed probe posted %d messages", got-before)
	}
	if got := limitRows(t, s); got != usageBefore {
		t.Fatalf("a failed probe added %d limit records", got-usageBefore)
	}
	if got, _ := s.Task(a.ID); got.State != "parked" {
		t.Fatalf("A must keep waiting: %s", got.State)
	}

	// C2: the next probe finds it usable — the pause lifts by itself, A and B start again.
	c.add(store.ProbeInterval)
	reply, _ = s.Hello(sp, "test", det, nil)
	if len(reply.Probes) != 1 {
		t.Fatalf("second probe: %+v", reply.Probes)
	}
	if err := s.ReportProbe(sp, store.ProbeResult{BotID: "demo-dev-1", Engine: "Claude Code", OK: true}); err != nil {
		t.Fatal(err)
	}
	eng = engineState(t, s, sp, "Claude Code")
	if eng.State != "ok" || eng.LimitBot != "" || eng.ProbeAt != 0 || eng.LimitReason != "" {
		t.Fatalf("the pause must be lifted: %+v", eng)
	}
	if got, _ := s.Task(a.ID); got.State != "ready" {
		t.Fatalf("A must go back to the queue: %s", got.State)
	}
	started := map[string]bool{}
	for i := 0; i < 2; i++ {
		next, err := s.NextRun(sp)
		if err != nil || next == nil {
			t.Fatalf("run %d after recovery: %+v %v", i, next, err)
		}
		started[next.TaskID] = true
	}
	if !started[a.ID] || !started[b.ID] {
		t.Fatalf("A and B must start after recovery: %v", started)
	}
	msgs, _ := s.Messages("group:demo")
	var said bool
	for _, m := range msgs {
		raw, _ := json.Marshal(m)
		if m.Author == "bot:demo-dev-1" && strings.Contains(string(raw), "恢复可用") {
			said = true
		}
	}
	if !said {
		t.Fatal("the dev bot must say it is back")
	}
}

// A second bot hitting a limit on an account already paused for another bot pauses the whole account.
func TestSecondBotWidensPause(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SetSlots(sp, 3)
	s.SaveSettings("demo", json.RawMessage(`{"designMode":"prototype"}`))
	s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit"})
	dev, _ := s.CreateTask("demo", store.NewTask{Title: "Page", Bot: "demo-dev-1", Design: true})
	design, _ := s.NextRun(sp)
	if design == nil || design.TaskID != dev.Deps[0] {
		t.Fatalf("design should start: %+v", design)
	}
	if err := s.FinishRun(sp, design.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit"}); err != nil {
		t.Fatal(err)
	}
	if eng := engineState(t, s, sp, "Claude Code"); eng.State != "limited" || eng.LimitBot != "" || !strings.Contains(eng.LimitReason, "整个账号") {
		t.Fatalf("two bots out: the whole account pauses: %+v", eng)
	}
}

func engineState(t *testing.T, s *store.Store, spaceID, name string) model.EngineState {
	t.Helper()
	spaces, err := s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		if sp.ID != spaceID {
			continue
		}
		for _, e := range sp.Engines {
			if e.Name == name {
				return e
			}
		}
	}
	t.Fatalf("no %s on %s", name, spaceID)
	return model.EngineState{}
}

func messageCount(t *testing.T, s *store.Store) int {
	t.Helper()
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	return len(msgs)
}

func limitRows(t *testing.T, s *store.Store) int {
	t.Helper()
	q, err := s.BotQuota(t.Context(), "demo-dev-1", "24h")
	if err != nil {
		t.Fatal(err)
	}
	return len(q.Limits)
}

func TestManualRetryWithoutParkedRun(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	det := store.Detected{Engines: []string{"claude", "script"}, Features: []string{store.FeatureProbe}}
	if _, err := s.Hello(sp, "test", det, nil); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "idle account", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(run, err)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit reached"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TaskAction(task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	const name = "Claude Code"
	for i, user := range []string{"alice", "bob"} {
		if err := s.ResetQuota(sp, name, user, 0); err != nil {
			t.Fatal(err)
		}
		reply, err := s.Hello(sp, "test", det, nil)
		if err != nil || len(reply.Probes) != 1 || reply.Probes[0].Engine != name {
			t.Fatal(reply.Probes, err)
		}
		if again, err := s.Hello(sp, "test", det, nil); err != nil || len(again.Probes) != 0 {
			t.Fatal(again.Probes, err)
		}
		if err := s.ReportProbe(sp, store.ProbeResult{Engine: name, BotID: reply.Probes[0].BotID, QuotaHit: i == 0, OK: i == 1}); err != nil {
			t.Fatal(err)
		}
		e := engineState(t, s, sp, name)
		if e.State != []string{"limited", "ok"}[i] || len(e.Resets) != i+1 || e.Resets[0].User != user || e.Resets[0].At != c.t.UnixMilli() {
			t.Fatal(e)
		}
		c.add(time.Second)
	}
}
