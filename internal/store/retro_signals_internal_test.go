package store

import (
	"fmt"

	"cadora/internal/model"
	"testing"
	"time"
)

func TestRetroSignalsCompareWithTheWeekBefore(t *testing.T) {
	d := func(done, byPerson int, anomalies map[string]int) signalInput {
		return signalInput{d: &RetroDigest{Totals: RetroTotals{Tasks: 10, Done: done, ByPerson: byPerson}, Anomalies: anomalies}}
	}
	got := retroSignals(d(8, 4, map[string]int{AnomalyIdleQueue: 5}), d(9, 1, map[string]int{AnomalyIdleQueue: 4}))
	if len(got) != 2 || got[0].Key != "human_discovery" || got[1].Key != "idle_queue" {
		t.Fatalf("signals = %+v", got)
	}
	if got[0].Now < 33 || got[0].Before > 11 {
		t.Fatalf("rate = %+v", got[0])
	}
	if s := retroSignals(d(8, 1, nil), d(8, 1, nil)); len(s) != 0 {
		t.Fatalf("nothing got worse: %+v", s)
	}
}

// A signal is raised once per week and at most one per day; the weekly retrospective gets it back with the
// person's choice and the number now.
func TestDueSignalAndWeeklyLookBack(t *testing.T) {
	s, now, _, _ := patrolSetup(t, true, 0) // Thursday 2026-12-10 12:00
	for i := 0; i < 4; i++ {
		at := now.Add(-time.Duration(i+1) * 24 * time.Hour).UnixMilli()
		if _, err := s.db.Exec(`INSERT INTO patrol_anomalies(fingerprint,kind,project_id,first_seen,last_seen) VALUES(?,?,?,?,?)`,
			fmt.Sprintf("f%d", i), AnomalyIdleQueue, "demo", at, at); err != nil {
			t.Fatal(err)
		}
	}
	j, err := s.dueSignal("demo", *now)
	if err != nil || j == nil || j.Signal.Key != "idle_queue" || j.Signal.Now != 4 {
		t.Fatalf("signal job = %+v, %v", j, err)
	}
	if again, _ := s.dueSignal("demo", *now); again != nil {
		t.Fatalf("one per day: %+v", again)
	}
	if later, _ := s.dueSignal("demo", now.Add(25*time.Hour)); later != nil {
		t.Fatalf("once per week: %+v", later)
	}
	d, err := s.AskPMDecision("demo", "", "要按我上面说的改吗？", j.Signal.String(), []model.Option{{ID: "apply", Label: "按你说的做"}, {ID: "skip", Label: "先不做"}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	s.SetRetroDecision(j.ID, d.ID)
	s.db.Exec("UPDATE decisions SET state='answered', choice='apply' WHERE id=?", d.ID)
	*now = now.AddDate(0, 0, 4) // Monday 12-14 12:00: the weekly one is due
	var weekly *RetroJob
	jobs, err := s.DueRetros()
	if err != nil {
		t.Fatal(err)
	}
	for i := range jobs {
		if jobs[i].Kind == RetroWeekly {
			weekly = &jobs[i]
		}
	}
	if weekly == nil || len(weekly.Proposals) != 1 || weekly.Proposals[0].Choice != "apply" || !weekly.Proposals[0].Decided || weekly.Proposals[0].Signal.Key != "idle_queue" {
		t.Fatalf("weekly proposals = %+v", weekly)
	}
}
