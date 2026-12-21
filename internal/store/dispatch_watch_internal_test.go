package store

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

type pmLine struct{ Text, Detail string }

// stallLines lists PM's group lines about dispatch (stalls and recoveries), oldest first.
func stallLines(t *testing.T, s *Store) []pmLine {
	t.Helper()
	rows, err := s.db.Query(`SELECT body FROM messages WHERE conversation_id='group:demo' AND author='pm' ORDER BY seq`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []pmLine
	for rows.Next() {
		var raw string
		rows.Scan(&raw)
		var b struct{ Text, Detail string }
		json.Unmarshal([]byte(raw), &b)
		if strings.Contains(b.Text, "派工") {
			out = append(out, pmLine{b.Text, b.Detail})
		}
	}
	return out
}

func pinControlPlane(t *testing.T, h cpHint) {
	t.Helper()
	old := controlPlaneHint
	controlPlaneHint = func() cpHint { return h }
	t.Cleanup(func() { controlPlaneHint = old })
}

// keepOnline moves the clock by d in one-minute steps, the space saying hello (and nothing more) each step.
func keepOnline(t *testing.T, s *Store, now *time.Time, sp string, d time.Duration, running []string) {
	t.Helper()
	for end := now.Add(d); now.Before(end); {
		*now = now.Add(time.Minute)
		if _, err := s.Hello(sp, "test", Detected{OS: "linux", Engines: []string{"claude", "script"}}, running); err != nil {
			t.Fatal(err)
		}
		for _, id := range running {
			s.RunEvents(sp, id, []RunEvent{{Kind: "log", Text: "working"}}) // the run goes on
		}
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
}

func countRows(t *testing.T, s *Store, q string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Supplement (1)(2): /next answering 5xx again and again is a stall at once; the line names the endpoint,
// the error and how many queued runs it holds up, and says what to run on which machine.
// C3: the same cause is reported once. Supplement (3): after recovery a new stall is reported again.
func TestDispatchStallNext5xx(t *testing.T) {
	pinControlPlane(t, cpHint{Docker: true})
	s, _, sp, ids := patrolSetup(t, true, 2)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	broken := errors.New("SQL logic error: no such column: t.hotfix_main (1)")
	for i := 0; i < NextFailStreak-1; i++ {
		s.noteNext(sp, broken)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if got := stallLines(t, s); len(got) != 0 {
		t.Fatalf("a single hiccup is not a stall yet: %+v", got)
	}
	s.noteNext(sp, broken)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	got := stallLines(t, s)
	if len(got) != 1 {
		t.Fatalf("want one stall line, got %+v", got)
	}
	line := got[0]
	for _, want := range []string{"派工停了", "/space/v1/next", "500", "2 个排队运行", "控制面那台机器", "docker compose exec cadora cadora backup /data/backup.db", "docker compose restart cadora"} {
		if !strings.Contains(line.Text, want) {
			t.Errorf("line misses %q: %s", want, line.Text)
		}
	}
	for _, want := range []string{"no such column: t.hotfix_main", ids[0], ids[1]} {
		if !strings.Contains(line.Detail, want) {
			t.Errorf("detail misses %q: %s", want, line.Detail)
		}
	}
	d, err := s.DiagnoseDispatch("demo")
	if err != nil || !d.Stalled || d.Cause != StallNext5xx || d.Affected != 2 {
		t.Fatalf("diagnosis = %+v, %v", d, err)
	}

	// C3: still broken, more failures: no second line.
	for i := 0; i < 5; i++ {
		s.noteNext(sp, broken)
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	if got := stallLines(t, s); len(got) != 1 {
		t.Fatalf("same cause reported again: %+v", got)
	}

	// Recovery: one line saying so, the record is gone.
	s.noteNext(sp, nil)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	got = stallLines(t, s)
	if len(got) != 2 || !strings.Contains(got[1].Text, "派工") || strings.Contains(got[1].Text, "停了") {
		t.Fatalf("want a recovery line, got %+v", got)
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM dispatch_stalls"); n != 0 {
		t.Fatalf("stall record kept after recovery")
	}

	// Stalls again: reported again.
	for i := 0; i < NextFailStreak; i++ {
		s.noteNext(sp, errors.New("database is locked"))
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	got = stallLines(t, s)
	if len(got) != 3 || !strings.Contains(got[2].Text, "派工停了") || !strings.Contains(got[2].Text, "docker compose logs --tail 200 cadora") {
		t.Fatalf("want the new stall reported, got %+v", got)
	}
}

// C2: a ready task, a free slot and no run started for more than 10 minutes: PM says dispatch stopped,
// why, and the command to run on the space's machine. C3: once.
func TestDispatchStallReadyTooLong(t *testing.T) {
	pinControlPlane(t, cpHint{Host: "cp-1"})
	s, now, sp, ids := patrolSetup(t, true, 1)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	keepOnline(t, s, now, sp, 9*time.Minute, []string{})
	if got := stallLines(t, s); len(got) != 0 {
		t.Fatalf("under 10 minutes is not a stall: %+v", got)
	}
	keepOnline(t, s, now, sp, 2*time.Minute, []string{})
	got := stallLines(t, s)
	if len(got) != 1 {
		t.Fatalf("want one stall line, got %+v", got)
	}
	for _, want := range []string{"派工停了", "VPS", "worker", "1 个排队运行", "空间机器 VPS", "systemctl --user restart cadora-space"} {
		if !strings.Contains(got[0].Text, want) {
			t.Errorf("line misses %q: %s", want, got[0].Text)
		}
	}
	if !strings.Contains(got[0].Detail, ids[0]) {
		t.Errorf("detail misses the task: %s", got[0].Detail)
	}
	keepOnline(t, s, now, sp, 10*time.Minute, []string{})
	if got := stallLines(t, s); len(got) != 1 {
		t.Fatalf("same cause reported again: %+v", got)
	}
}

// C4: when a new run is started, no stall line — even for a task that waited long.
func TestDispatchNoStallWhenRunStarts(t *testing.T) {
	s, now, sp, _ := patrolSetup(t, true, 2)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	keepOnline(t, s, now, sp, 9*time.Minute, []string{})
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("next = %v, %v", spec, err)
	}
	keepOnline(t, s, now, sp, 10*time.Minute, []string{spec.RunID})
	if got := stallLines(t, s); len(got) != 0 {
		t.Fatalf("dispatch works, yet: %+v", got)
	}
	d, err := s.DiagnoseDispatch("demo")
	if err != nil || d.Stalled {
		t.Fatalf("diagnosis = %+v, %v", d, err)
	}
}

// C1: diagnosis and healing run directly: no task, no queued run of their own, no slot taken. A slot held
// by a run the space does not run is released and the run goes back to the queue.
func TestDispatchHealDirect(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	spec, _ := s.NextRun(sp)
	if spec == nil {
		t.Fatal("no run")
	}
	*now = now.Add(time.Minute)
	s.RunEvents(sp, spec.RunID, nil)
	if _, err := s.Hello(sp, "test", Detected{OS: "linux", Engines: []string{"claude"}}, []string{}); err != nil {
		t.Fatal(err)
	}
	tasks := countRows(t, s, "SELECT COUNT(*) FROM tasks")
	runs := countRows(t, s, "SELECT COUNT(*) FROM runs")
	d, err := s.DiagnoseDispatch("demo")
	if err != nil || len(d.Ghosts) != 1 || d.Ghosts[0].Run != spec.RunID {
		t.Fatalf("diagnosis = %+v, %v", d, err)
	}
	if countRows(t, s, "SELECT COUNT(*) FROM runs") != runs || countRows(t, s, "SELECT COUNT(*) FROM tasks") != tasks {
		t.Fatal("diagnosis changed something")
	}
	h, err := s.HealDispatch("demo")
	if err != nil || len(h.Released) != 1 || h.Text == "" {
		t.Fatalf("heal = %+v, %v", h, err)
	}
	if countRows(t, s, "SELECT COUNT(*) FROM tasks") != tasks {
		t.Fatal("healing created a task")
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM runs WHERE space_id=? AND state='running'", sp); n != 0 {
		t.Fatalf("slot still held: %d", n)
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM runs WHERE task_id=? AND state='queued'", ids[0]); n != 1 {
		t.Fatalf("the released run is not queued again: %d", n)
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM runs WHERE kind='investigate'"); n != 0 {
		t.Fatal("healing queued an investigation")
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM messages WHERE conversation_id='group:demo' AND author='pm' AND body LIKE '%槽位放出来%'"); n != 1 {
		t.Fatalf("PM did not say what it did: %d", n)
	}
	// Nothing left to heal: nothing changes, nothing is said.
	h, err = s.HealDispatch("demo")
	if err != nil || h.Text != "" || len(h.Released) != 0 {
		t.Fatalf("second heal = %+v, %v", h, err)
	}
}

// The stall sentence keeps the endpoint, the error code and the command after PM's formatter.
func TestDispatchStallLineSurvivesFormatting(t *testing.T) {
	d := &DispatchDiagnosis{Reason: "派工接口 /space/v1/next 连续 3 次报 500 错误", Affected: 4, Tasks: []string{"T-1"},
		Machine: "控制面那台机器 cp-1", Command: "journalctl --user -u cadora-server -n 200",
		Next: &NextFailure{Status: 500, Count: 3, Error: "no such column: x"}}
	text, detail := d.stallLine()
	head, _ := FormatPMText(text, detail)
	if head != strings.TrimSpace(text) {
		t.Fatalf("formatter changed the line:\n got %s\nwant %s", head, text)
	}
}

// v42 can run again on a database that already has it (rule db-migration-idempotent-next-number).
func TestSchemaV42Idempotent(t *testing.T) {
	s, _, _, _ := patrolSetup(t, false, 0)
	if _, err := s.db.Exec(schemaV42); err != nil {
		t.Fatal(err)
	}
	if err := checkSchema(s.db, len(migrations), nil); err != nil {
		t.Fatal(err)
	}
}
