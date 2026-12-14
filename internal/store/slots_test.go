package store

import (
	"strings"
	"testing"

	"cadora/internal/flow"
)

func TestSlotSharesSnapshot(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=5 WHERE id=?", sp)
	s.testExec(t, "UPDATE runs SET state='running',started=123,space_id=? WHERE task_id='T-1'", sp)
	s.testExec(t, "UPDATE runs SET state='running',kind='integrate',bot_id='',space_id=? WHERE task_id='T-2'", sp)
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-2'")
	read := func() flow.BotShare {
		t.Helper()
		p, err := s.SlotShares("demo")
		if err != nil || p.Total != 5 || p.Occupied != 2 || p.Free != 3 {
			t.Fatal(p, err)
		}
		for _, b := range p.Bots {
			if b.BotID == "demo-dev-1" && b.Running == 2 && b.LastStart == 123 {
				return b
			}
		}
		t.Fatal(p)
		return flow.BotShare{}
	}
	if b := read(); b.Queued != 1 || b.Target != 5 || b.Additional != 3 {
		t.Fatal(b)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='limited',limit_reason='window exhausted',limited_until=1800000000000")
	if b := read(); b.Target != 0 || b.Additional != 0 || !strings.Contains(b.Basis, "window exhausted") {
		t.Fatal(b)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='ok'")
	if b := read(); b.Target != 5 || b.Additional != 3 {
		t.Fatal(b)
	}
	s.testExec(t, `UPDATE tasks SET deps='["T-1"]' WHERE id='T-3'`)
	if b := read(); b.Queued != 0 || b.Target != 0 {
		t.Fatal(b)
	}
}

func slotTeam(t *testing.T) (*Store, string) {
	t.Helper()
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=4")
	s.testExec(t, "UPDATE tasks SET bot_pinned=0")
	s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE space_id=? AND engine='Codex'", sp)
	for _, key := range []string{"codex", "script"} {
		if _, err := s.AddBot("demo", "dev", key, key); err != nil {
			t.Fatal(err)
		}
	}
	s.testExec(t, "UPDATE engine_accounts SET utilization=CASE engine WHEN 'Codex' THEN 0.1 ELSE 0.6 END")
	return s, sp
}

func claimSlot(t *testing.T, s *Store, sp string) *RunSpec {
	t.Helper()
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		p, _ := s.SlotShares("demo")
		t.Fatalf("claim: %v, %+v", err, p)
	}
	return run
}

func TestDispatchSlotShares(t *testing.T) {
	for _, active := range []bool{false, true} {
		s, sp := slotTeam(t)
		if active {
			s.testExec(t, "UPDATE tasks SET kind='parent',state='triage' WHERE id='T-6'")
			s.testExec(t, "UPDATE tasks SET parent_id='T-6' WHERE id<>'T-6'")
		}
		counts := map[string]int{}
		for range 4 {
			counts[claimSlot(t, s, sp).Engine.Key]++
		}
		extra := "codex"
		if active {
			extra = "claude"
		}
		if len(counts) != 3 || counts[extra] != 2 {
			t.Fatalf("active=%v: %v", active, counts)
		}
	}
}

func TestDispatchSlotRecovery(t *testing.T) {
	s, sp := slotTeam(t)
	s.testExec(t, "UPDATE engine_accounts SET state='limited' WHERE engine='Codex'")
	var last *RunSpec
	counts := map[string]int{}
	for range 4 {
		last = claimSlot(t, s, sp)
		counts[last.Engine.Key]++
	}
	if counts["claude"] != 2 || counts["script"] != 2 {
		t.Fatal(counts)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='ok'")
	if run, err := s.NextRun(sp); err != nil || run != nil {
		t.Fatal(run, err)
	}
	s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", last.RunID)
	if run := claimSlot(t, s, sp); run.Engine.Key != "codex" {
		t.Fatal(run)
	}
}

func TestDispatchSharedStageSlots(t *testing.T) {
	for _, stage := range []struct{ kind, state string }{{"verify", "verifying"}, {"integrate", "integrating"}} {
		s, sp := slotTeam(t)
		s.testExec(t, "UPDATE tasks SET state=?,priority='high' WHERE id='T-2'", stage.state)
		s.testExec(t, "UPDATE runs SET kind=?,bot_id='' WHERE task_id='T-2'", stage.kind)
		s.testExec(t, "UPDATE runs SET state='running',space_id=? WHERE task_id='T-1'", sp)
		if run := claimSlot(t, s, sp); run.Kind != "dev" || run.Engine.Key == "claude" {
			t.Fatal(run)
		}
		s.testExec(t, "UPDATE runs SET state='done' WHERE task_id='T-1'")
		if run := claimSlot(t, s, sp); run.Kind != stage.kind {
			t.Fatal(run)
		}
		p, err := s.SlotShares("demo")
		if err != nil || p.Occupied != 2 || p.Bots[0].Running != 1 || p.Bots[0].Additional != 0 {
			t.Fatal(p, err)
		}
	}
}

func TestDispatchExhaustedPreferredBot(t *testing.T) {
	for _, limit := range []string{"utilization=1", "state='limited',limit_source='engine'"} {
		s, sp := slotTeam(t)
		s.testExec(t, "UPDATE engine_accounts SET "+limit+" WHERE engine='Claude Code'")
		for range 4 {
			if run := claimSlot(t, s, sp); run.Engine.Key == "claude" {
				t.Fatal(run)
			}
		}
	}
}
