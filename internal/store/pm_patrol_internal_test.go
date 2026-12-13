package store

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

// patrolSetup: a project with one single-slot space (assigned only when assign is true), a clock the
// test moves, and n tasks created in order (each with its first dev run queued).
func patrolSetup(t *testing.T, assign bool, n int) (*Store, *time.Time, string, []string) {
	t.Helper()
	PasswordRounds = 1000
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "VPS", 1, []string{"linux"}, Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if assign {
		s.AssignSpace("demo", sp)
	}
	var ids []string
	for i := 0; i < n; i++ {
		task, err := s.CreateTask("demo", NewTask{Title: fmt.Sprintf("task %d", i+1), Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, task.ID)
	}
	return s, &now, sp, ids
}

func patrolCount(t *testing.T, s *Store) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM patrol_runs").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func openOfKind(t *testing.T, s *Store, kind string) []model.Anomaly {
	t.Helper()
	all, err := s.Anomalies("demo", true)
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Anomaly
	for _, a := range all {
		if a.Kind == kind {
			out = append(out, a)
		}
	}
	return out
}

// C1: while the scheduler ticks, a pass runs once 5 minutes have passed since the last one and the
// anomalies it finds are recorded with kind, task and first-seen time.
func TestPatrolEveryFiveMinutes(t *testing.T) {
	s, now, _, ids := patrolSetup(t, false, 1) // no space assigned: the queued run can never start
	start := *now
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if at, trigger, _ := s.LastPatrol(); at != start.UnixMilli() || trigger != "interval" {
		t.Fatalf("first tick must patrol: at=%d trigger=%q", at, trigger)
	}
	*now = start.Add(time.Minute)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if n := patrolCount(t, s); n != 1 {
		t.Fatalf("a minute later nothing new is due, passes = %d", n)
	}
	*now = start.Add(PatrolEvery)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if at, trigger, _ := s.LastPatrol(); at != now.UnixMilli() || trigger != "interval" {
		t.Fatalf("5 minutes later the pass is due: at=%d trigger=%q", at, trigger)
	}
	idle := openOfKind(t, s, AnomalyIdleQueue)
	if len(idle) != 1 {
		t.Fatalf("idle queue anomaly: %+v", idle)
	}
	a := idle[0]
	if a.TaskID != ids[0] || a.FirstSeen != now.UnixMilli() || a.Fingerprint == "" || a.Trigger != "interval" || !strings.Contains(a.Detail, ids[0]) {
		t.Fatalf("record = %+v", a)
	}
	if len(a.Tasks) != 1 || a.Tasks[0] != ids[0] {
		t.Fatalf("tasks = %v", a.Tasks)
	}
	// It is also in the task's run records.
	runs, err := s.Runs(ids[0])
	if err != nil || len(runs) != 1 || len(runs[0].Anomalies) != 1 || runs[0].Anomalies[0].Kind != AnomalyIdleQueue {
		t.Fatalf("runs = %+v, %v", runs, err)
	}
}

// C2: a failed run triggers a self-check right away, recorded on the failed run.
func TestPatrolSelfCheckOnFailure(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	*now = now.Add(time.Minute)
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("next: %v %v", spec, err)
	}
	*now = now.Add(10 * time.Minute)
	if err := s.FinishRun(sp, spec.RunID, RunResult{Outcome: "failed", Summary: "测试没过", Commits: 1}); err != nil {
		t.Fatal(err)
	}
	at, trigger, _ := s.LastPatrol()
	if at != now.UnixMilli() || !strings.HasPrefix(trigger, "event:") || !strings.Contains(trigger, AnomalyTaskFailed) {
		t.Fatalf("self-check after failure: at=%d trigger=%q", at, trigger)
	}
	failed := openOfKind(t, s, AnomalyTaskFailed)
	if len(failed) != 1 || failed[0].TaskID != ids[0] || failed[0].RunID != spec.RunID || failed[0].FirstSeen != now.UnixMilli() {
		t.Fatalf("failed = %+v", failed)
	}
	runs, _ := s.Runs(ids[0])
	var onRun bool
	for _, r := range runs {
		if r.ID == spec.RunID && len(r.Anomalies) == 1 && r.Anomalies[0].Kind == AnomalyTaskFailed {
			onRun = true
		}
	}
	if !onRun {
		t.Fatalf("the failure must be in the failed run's record: %+v", runs)
	}
}

// C2: more than 3 retries of one step triggers a self-check on the next tick, not 5 minutes later.
func TestPatrolSelfCheckOnRetries(t *testing.T) {
	s, now, _, ids := patrolSetup(t, false, 1)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	for i := 2; i <= RetryLimit+2; i++ {
		s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary,ended)
			VALUES(?,?,'dev','demo-dev-1','','claude','failed',?,?,?,'又失败了',?)`, fmt.Sprintf("R-x%d", i), ids[0], now.UnixMilli(), now.UnixMilli(), i, now.UnixMilli())
	}
	// Still 5 + 1 runs of the dev step, the queued one included: more than 1 + RetryLimit.
	*now = now.Add(15 * time.Second)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	_, trigger, _ := s.LastPatrol()
	if !strings.Contains(trigger, AnomalyRetryExceeded) {
		t.Fatalf("trigger = %q", trigger)
	}
	r := openOfKind(t, s, AnomalyRetryExceeded)
	if len(r) != 1 || r[0].TaskID != ids[0] || r[0].FirstSeen != now.UnixMilli() {
		t.Fatalf("retries = %+v", r)
	}
}

// C2: 0 running while the queue is not empty triggers a self-check once the grace period is over.
func TestPatrolSelfCheckOnIdleQueue(t *testing.T) {
	s, now, _, ids := patrolSetup(t, false, 2)
	start := *now
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if got := openOfKind(t, s, AnomalyIdleQueue); len(got) != 0 {
		t.Fatalf("fresh queue is not idle yet: %+v", got)
	}
	*now = start.Add(PatrolGrace)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if _, trigger, _ := s.LastPatrol(); trigger != "event:"+AnomalyIdleQueue {
		t.Fatalf("trigger = %q", trigger)
	}
	got := openOfKind(t, s, AnomalyIdleQueue)
	if len(got) != 1 || got[0].TaskID != ids[0] || strings.Join(got[0].Tasks, ",") != ids[0]+","+ids[1] {
		t.Fatalf("idle = %+v", got)
	}
}

// C2: a slot taken by a run the space does not say it runs triggers a self-check on the next hello's tick.
func TestPatrolSelfCheckOnSlotMismatch(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	spec, _ := s.NextRun(sp)
	if spec == nil {
		t.Fatal("no run")
	}
	*now = now.Add(30 * time.Second)
	if _, err := s.Hello(sp, "test", Detected{Engines: []string{"claude"}}, []string{spec.RunID}); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if got := openOfKind(t, s, AnomalySlotMismatch); len(got) != 0 {
		t.Fatalf("the space runs what holds the slot: %+v", got)
	}
	*now = now.Add(30 * time.Second)
	s.RunEvents(sp, spec.RunID, nil) // the heartbeat goes on, the run is not lost
	if _, err := s.Hello(sp, "test", Detected{Engines: []string{"claude"}}, []string{}); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if _, trigger, _ := s.LastPatrol(); trigger != "event:"+AnomalySlotMismatch {
		t.Fatalf("trigger = %q", trigger)
	}
	got := openOfKind(t, s, AnomalySlotMismatch)
	if len(got) != 1 || got[0].SpaceID != sp || got[0].TaskID != ids[0] || got[0].RunID != spec.RunID {
		t.Fatalf("mismatch = %+v", got)
	}
}

// C2: an active task with no progress for 30 minutes triggers a self-check then, not at the next pass.
func TestPatrolSelfCheckOnStall(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	start := *now
	spec, _ := s.NextRun(sp)
	if spec == nil {
		t.Fatal("no run")
	}
	s.RunEvents(sp, spec.RunID, []RunEvent{{Kind: "activity", Text: "改 app.tsx"}})
	for m := 1; m <= 31; m++ {
		*now = start.Add(time.Duration(m) * time.Minute)
		if _, err := s.RunEvents(sp, spec.RunID, nil); err != nil { // heartbeat only, no progress
			t.Fatal(err)
		}
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
		stalled := openOfKind(t, s, AnomalyStalled)
		if m < 30 && len(stalled) != 0 {
			t.Fatalf("minute %d: not stalled yet: %+v", m, stalled)
		}
		if m == 30 {
			if len(stalled) != 1 || stalled[0].TaskID != ids[0] || stalled[0].FirstSeen != now.UnixMilli() || stalled[0].Trigger != "event:"+AnomalyStalled {
				t.Fatalf("minute 30: %+v", stalled)
			}
		}
	}
	// Progress clears it at the next pass.
	s.RunEvents(sp, spec.RunID, []RunEvent{{Kind: "log", Text: "go test ./..."}})
	if _, err := s.Patrol("interval"); err != nil {
		t.Fatal(err)
	}
	if got := openOfKind(t, s, AnomalyStalled); len(got) != 0 {
		t.Fatalf("progress must clear it: %+v", got)
	}
}

// C3: the same anomaly keeps its fingerprint and record across passes; different ones differ.
func TestPatrolFingerprints(t *testing.T) {
	s, now, _, ids := patrolSetup(t, false, 2)
	*now = now.Add(PatrolGrace)
	for _, id := range ids {
		s.testExec(t, `UPDATE tasks SET state='failed' WHERE id=?`, id)
	}
	first, err := s.Patrol("interval")
	if err != nil {
		t.Fatal(err)
	}
	firstAt := now.UnixMilli()
	*now = now.Add(PatrolEvery)
	second, err := s.Patrol("interval")
	if err != nil {
		t.Fatal(err)
	}
	fp := func(r *PatrolResult) map[string]string {
		m := map[string]string{}
		for _, a := range r.Found {
			m[a.Kind+"/"+a.TaskID+"/"+a.SpaceID] = a.Fingerprint
		}
		return m
	}
	a, b := fp(first), fp(second)
	if len(a) != 2 || fmt.Sprint(a) != fmt.Sprint(b) { // two failed tasks
		t.Fatalf("fingerprints changed:\n%v\n%v", a, b)
	}
	if len(second.New) != 0 {
		t.Fatalf("nothing is new the second time: %v", second.New)
	}
	seen := map[string]bool{}
	for _, f := range a {
		if seen[f] {
			t.Fatalf("different anomalies share a fingerprint: %v", a)
		}
		seen[f] = true
	}
	for _, x := range second.Found {
		if x.FirstSeen != firstAt || x.LastSeen != now.UnixMilli() {
			t.Fatalf("first seen must stay, last seen moves: %+v", x)
		}
	}
	var rows int
	s.db.QueryRow("SELECT COUNT(*) FROM patrol_anomalies").Scan(&rows)
	if rows != 2 {
		t.Fatalf("one record per anomaly, got %d", rows)
	}
	if AnomalyFingerprint(AnomalyTaskFailed, "task:T-1") != AnomalyFingerprint(AnomalyTaskFailed, "task:T-1") ||
		AnomalyFingerprint(AnomalyTaskFailed, "task:T-1") == AnomalyFingerprint(AnomalyStalled, "task:T-1") ||
		AnomalyFingerprint(AnomalyTaskFailed, "task:T-1") == AnomalyFingerprint(AnomalyTaskFailed, "task:T-2") {
		t.Fatal("fingerprint must depend on kind and scope only")
	}
	// Cleared, then back: resolved record kept, a new one opens with the same fingerprint.
	s.testExec(t, `UPDATE tasks SET state='ready' WHERE id=?`, ids[0])
	*now = now.Add(PatrolEvery)
	third, _ := s.Patrol("interval")
	if len(third.Resolved) != 1 || third.Resolved[0] != a[AnomalyTaskFailed+"/"+ids[0]+"/"] {
		t.Fatalf("resolved = %v", third.Resolved)
	}
	s.testExec(t, `UPDATE tasks SET state='failed' WHERE id=?`, ids[0])
	*now = now.Add(PatrolEvery)
	fourth, _ := s.Patrol("interval")
	if len(fourth.New) != 1 || fourth.New[0] != a[AnomalyTaskFailed+"/"+ids[0]+"/"] {
		t.Fatalf("reappearing anomaly keeps its fingerprint: %v", fourth.New)
	}
}

// C4: a pass takes no slot and changes no task, run, bot, space or queue position.
func TestPatrolTouchesNothing(t *testing.T) {
	s, now, sp, _ := patrolSetup(t, true, 3)
	if _, err := s.MoveTask("T-3", 1); err != nil {
		t.Fatal(err)
	}
	spec, _ := s.NextRun(sp)
	if spec == nil {
		t.Fatal("no run")
	}
	*now = now.Add(40 * time.Minute) // stalled, failed-looking and idle conditions all around
	s.testExec(t, `UPDATE tasks SET state='failed' WHERE id='T-2'`)
	s.testExec(t, `UPDATE runs SET heartbeat=? WHERE id=?`, now.UnixMilli(), spec.RunID)
	snap := func() string {
		var b strings.Builder
		for _, q := range []string{
			"SELECT id||state||queue_pos||updated||parked_reason FROM tasks ORDER BY id",
			"SELECT id||state||space_id||cancel||attempt FROM runs ORDER BY id",
			"SELECT id||status||current_task_id||activity FROM bots ORDER BY id",
			"SELECT id||state||slots FROM spaces ORDER BY id",
			"SELECT COUNT(*) FROM messages",
			"SELECT COUNT(*) FROM decisions",
		} {
			rows, err := s.db.Query(q)
			if err != nil {
				t.Fatal(err)
			}
			for rows.Next() {
				var v string
				rows.Scan(&v)
				b.WriteString(v + "\n")
			}
			rows.Close()
		}
		return b.String()
	}
	before := snap()
	order := func() string {
		q, err := s.Queue("demo")
		if err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, e := range q {
			ids = append(ids, e.ID)
		}
		return strings.Join(ids, ",")
	}
	orderBefore := order()
	res, err := s.Patrol("interval")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Found) == 0 {
		t.Fatal("expected findings")
	}
	if _, err := s.PatrolTick(); err != nil {
		t.Fatal(err)
	}
	if after := snap(); after != before {
		t.Fatalf("patrol changed scheduler state:\nbefore:\n%s\nafter:\n%s", before, after)
	}
	if got := order(); got != orderBefore {
		t.Fatalf("queue order %s → %s", orderBefore, got)
	}
}

// v41 can run again on a database that already has it (or part of it), and an older database
// upgraded through it passes the startup schema check.
func TestSchemaV41Idempotent(t *testing.T) {
	s, _, _, _ := patrolSetup(t, false, 0)
	s.testExec(t, "DROP TABLE run_progress")
	for i := 0; i < 2; i++ {
		if _, err := s.db.Exec(schemaV41); err != nil {
			t.Fatalf("run %d: %v", i+1, err)
		}
	}
	if err := checkSchema(s.db, len(migrations), nil); err != nil {
		t.Fatal(err)
	}
	old, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	if _, err := old.db.Exec("DROP TABLE patrol_anomalies; DROP TABLE patrol_runs; DROP TABLE run_progress; DROP TABLE space_reports; PRAGMA user_version=40"); err != nil {
		t.Fatal(err)
	}
	if err := old.migrate(); err != nil {
		t.Fatalf("v40 → v41: %v", err)
	}
}
