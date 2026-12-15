package store

import (
	"strings"
	"testing"
)

func openDecisionsOfKind(t *testing.T, s *Store, kind string) []string {
	t.Helper()
	rows, err := s.db.Query("SELECT id FROM decisions WHERE project_id='demo' AND kind=? AND state='open' ORDER BY id", kind)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	return ids
}

// Two started tasks wait for a bot that ran out of quota while another bot could work: PM asks once
// whether to cap started tasks per bot; "最多 2 个" writes the setting, and new work prefers other bots.
func TestOrchestrationAsksForWipCapOnPileUp(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 3)
	if _, err := s.Hello(sp, "dev", Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "codex", "script"}}, nil); err != nil {
		t.Fatal(err)
	}
	// T-1 and T-2 started on demo-dev-1 and wait (parked); T-3 has not started.
	at := now.UnixMilli() - 3600_000
	for _, id := range ids[:2] {
		if _, err := s.db.Exec("UPDATE runs SET state='suspended', started=?, ended=? WHERE task_id=?", at, at+60_000, id); err != nil {
			t.Fatal(err)
		}
		if _, err := s.db.Exec("UPDATE tasks SET state='parked', parked_reason='等额度' WHERE id=?", id); err != nil {
			t.Fatal(err)
		}
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != ids[2] {
		t.Fatalf("T-3 runs: %v %+v", err, run)
	}
	if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "quota", Summary: "You've hit your usage limit", ResetAt: now.Add(5 * 3600_000_000_000).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if got := openDecisionsOfKind(t, s, decisionOrch); len(got) != 0 {
		t.Fatalf("no other bot can work yet, nothing to ask: %v", got)
	}

	codex, err := s.AddBot("demo", "dev", "Codex-1", "codex")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	cards := openDecisionsOfKind(t, s, decisionOrch)
	if len(cards) != 1 {
		t.Fatalf("one orchestration card: %v", cards)
	}
	var q string
	s.db.QueryRow("SELECT question FROM decisions WHERE id=?", cards[0]).Scan(&q)
	if !strings.Contains(q, ids[0]+"、"+ids[1]) || !strings.Contains(q, "Codex-1") || !strings.Contains(q, "不超过") {
		t.Fatalf("question = %q", q)
	}
	if _, err := s.Decide(cards[0], OrchOptCap2); err != nil {
		t.Fatal(err)
	}
	p, _ := s.Project("demo")
	if p.Settings.BotWipCap != 2 {
		t.Fatalf("cap = %d", p.Settings.BotWipCap)
	}
	if underWipCap(s.db, 2, "demo-dev-1") || !underWipCap(s.db, 2, codex.ID) {
		t.Fatal("demo-dev-1 holds 2 started tasks, Codex-1 none")
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM decisions WHERE kind=?", decisionOrch).Scan(&n)
	if n != 1 {
		t.Fatalf("asked once: %d cards", n)
	}
	if _, err := s.SaveSettings("demo", []byte(`{"botWipCap":11}`)); err == nil {
		t.Fatal("cap above 10 must be refused")
	}
}

// A not-started task whose bot ran out of quota, that only a bigger bot could take, waits for the
// person's answer; handing it over moves it now.
func TestOrchestrationAsksBeforeABiggerBotTakesOver(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 2)
	s.Hello(sp, "dev", Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "codex", "script"}}, nil)
	big, err := s.AddBot("demo", "dev", "Codex-L", "codex")
	if err != nil {
		t.Fatal(err)
	}
	large := []string{"large"}
	if _, err := s.UpdateBot(big.ID, BotPatch{Levels: &large}); err != nil {
		t.Fatal(err)
	}
	run, _ := s.NextRun(sp)
	if run == nil {
		t.Fatal("no run")
	}
	s.FinishRun(sp, run.RunID, RunResult{Outcome: "quota", Summary: "You've hit your usage limit", ResetAt: now.Add(5 * 3600_000_000_000).UnixMilli()})
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	cards := openDecisionsOfKind(t, s, decisionStandIn)
	if len(cards) != 2 {
		t.Fatalf("one card per waiting task: %v", cards)
	}
	if got, _ := s.Task(ids[1]); got.BotID != "demo-dev-1" {
		t.Fatalf("waits for the answer: %s", got.BotID)
	}
	var target, q string
	for _, id := range cards {
		var task string
		s.db.QueryRow("SELECT task_id, question FROM decisions WHERE id=?", id).Scan(&task, &q)
		if task == ids[1] {
			target = id
			if !strings.Contains(q, "Codex-L") || !strings.Contains(q, "成本更高") {
				t.Fatalf("question = %q", q)
			}
		}
	}
	s.Sweep()
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM decisions WHERE kind=?", decisionStandIn).Scan(&n)
	if n != 2 {
		t.Fatalf("asked once per task: %d", n)
	}
	if _, err := s.Decide(target, OrchOptStandIn); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(ids[1]); got.BotID != big.ID || got.State != "ready" {
		t.Fatalf("handed over: bot=%s state=%s", got.BotID, got.State)
	}
}
