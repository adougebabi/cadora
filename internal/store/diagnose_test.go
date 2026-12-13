package store_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// T-170 C1: one call says when the scheduler last advanced, how many workers are online, how many slots
// are taken.
func TestDiagnoseHealthy(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatalf("next: %v %v", run, err)
	}
	s.NoteNext(200, nil, true)
	d := s.Diagnose("demo")
	if d.Verdict != "healthy" || d.Cause != "" {
		t.Fatalf("verdict: %+v", d)
	}
	if !strings.Contains(d.Scheduler.LastAdvance, "12-10 12:00:00") {
		t.Fatalf("last advance: %q", d.Scheduler.LastAdvance)
	}
	if d.Spaces == nil || d.Spaces.Online != 1 || d.Spaces.SlotsUsed != 1 || d.Spaces.Slots != 1 || d.Spaces.Runners != 1 {
		t.Fatalf("spaces: %+v", d.Spaces)
	}
	if got := d.Spaces.Items[0].Running; len(got) != 1 || got[0].Run != run.RunID || !got[0].Alive {
		t.Fatalf("running: %+v", got)
	}
	if !strings.Contains(d.Headline, "1/1 个空间在线，槽位 1/1 已占") {
		t.Fatal(d.Headline)
	}
}

// Supplement (1)/(2): ready tasks and no new run for over 10 minutes → unhealthy, "调度没拉起".
func TestDiagnoseReadyButNothingStarts(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	s.Sweep()
	s.NoteNext(200, nil, false)
	c.add(9 * time.Minute)
	s.Sweep()
	s.NoteNext(200, nil, false)
	if d := s.Diagnose("demo"); d.Verdict != "healthy" {
		t.Fatalf("9 minutes: %+v", d)
	}
	c.add(2 * time.Minute)
	s.Sweep()
	s.NoteNext(200, nil, false)
	d := s.Diagnose("demo")
	if d.Verdict != "unhealthy" || d.Cause != store.CauseNotDispatching || d.CauseText != "调度没拉起" {
		t.Fatalf("11 minutes: %+v", d)
	}
	is := d.Issues[0]
	if !strings.Contains(is.Endpoint, "/space/v1/next") || !strings.Contains(is.Error, task.ID) || !strings.Contains(is.FirstSeen, "12-10 12:10") {
		t.Fatalf("issue: %+v", is)
	}
	if !strings.Contains(d.Headline, "调度没拉起") {
		t.Fatal(d.Headline)
	}
}

// Supplement (1)/(2): /next keeps answering 5xx → unhealthy, "拉起了但 /next 报错", with the endpoint,
// the error and when it first appeared.
func TestDiagnoseNextFailing(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	s.Sweep()
	boom := errors.New("SQL logic error: no such column: t.hotfix_main")
	s.NoteNext(500, boom, false)
	c.add(time.Minute)
	s.NoteNext(500, boom, false)
	if d := s.Diagnose("demo"); d.Verdict != "healthy" || d.Dispatch.ErrorStreak != 2 {
		t.Fatalf("two errors are not yet a streak: %+v", d)
	}
	c.add(time.Minute)
	s.Sweep()
	s.NoteNext(503, boom, false)
	d := s.Diagnose("demo")
	if d.Verdict != "unhealthy" || d.Cause != store.CauseNextError || d.CauseText != "拉起了但 /next 报错" {
		t.Fatalf("verdict: %+v", d)
	}
	is := d.Issues[0]
	if is.Endpoint != store.NextEndpoint || !strings.Contains(is.Error, "no such column") || !strings.Contains(is.FirstSeen, "12-10 12:00:00") || is.Count != 3 {
		t.Fatalf("issue: %+v", is)
	}
	for _, part := range []string{"/space/v1/next", "no such column", "12-10 12:00:00"} {
		if !strings.Contains(d.Headline, part) {
			t.Fatalf("headline misses %q: %s", part, d.Headline)
		}
	}
	// Still failing 20 minutes later: the stalled ready task does not hide which side failed.
	c.add(20 * time.Minute)
	s.Sweep()
	s.NoteNext(500, boom, false)
	if d := s.Diagnose("demo"); d.Cause != store.CauseNextError {
		t.Fatalf("later: %+v", d)
	}
	// One good answer ends the streak.
	s.NoteNext(200, nil, true)
	if d := s.Diagnose("demo"); d.Dispatch.ErrorStreak != 0 || d.Dispatch.FirstError != "" {
		t.Fatalf("recovered: %+v", d.Dispatch)
	}
}

// C4: what cannot be read is said to be unavailable, with the reason; never "healthy" with empty data.
func TestDiagnoseUnavailable(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.Sweep()
	s.Close()
	d := s.Diagnose("demo")
	if d.Verdict != "unknown" || d.Spaces != nil || len(d.Unavailable) == 0 {
		t.Fatalf("closed database: %+v", d)
	}
	if !strings.Contains(d.Headline, "取不到") || !strings.Contains(d.Unavailable[0], "database is closed") {
		t.Fatalf("reason: %+v", d)
	}
	if _, err := s.EngineQuotas("demo", ""); err == nil {
		t.Fatal("quota read on a closed database must fail")
	}
	if _, _, _, err := s.TaskLogTail("T-1", 10); err == nil || !strings.Contains(err.Error(), "读运行记录失败") {
		t.Fatalf("log: %v", err)
	}
}

// C2: the quota judgement with its evidence, and whether it has been lifted.
func TestEngineQuotasBasis(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "first", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	left, limit := 0., 100.
	q := &engine.QuotaReport{Source: "rate_limit_event", Account: "team-1", Window: "five_hour", Remaining: &left, Limit: &limit, Unit: "%", Raw: "You've hit your usage limit"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "limit", Quota: q, ResetAt: c.t.Add(15 * time.Minute).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	qs, err := s.EngineQuotas("demo", "claude")
	if err != nil || len(qs) != 1 {
		t.Fatalf("quotas: %+v %v", qs, err)
	}
	got := qs[0]
	if !got.Limited || got.Released || got.Basis == nil || got.Basis.Run != run.RunID || got.Basis.Task != task.ID ||
		!strings.Contains(got.Basis.Error, "usage limit") || !strings.Contains(got.Basis.RecordedAt, "12-10 12:00") || !strings.Contains(got.ReleasedHow, "未解除") {
		t.Fatalf("limited: %+v %+v", got, got.Basis)
	}
	if err := s.ResetQuota(sp, got.Engine, "me", 0); err != nil {
		t.Fatal(err)
	}
	qs, _ = s.EngineQuotas("demo", "claude")
	if got := qs[0]; got.Limited || !got.Released || !strings.Contains(got.ReleasedHow, "me") || got.Basis == nil || got.Basis.Run != run.RunID {
		t.Fatalf("reset: %+v", got)
	}
	if qs, err := s.EngineQuotas("demo", "nope"); err != nil || len(qs) != 0 {
		t.Fatalf("no such engine: %+v %v", qs, err)
	}
}

// C3: the last lines of the newest run's log; a missing log is an error with the reason.
func TestTaskLogTail(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	if _, _, _, err := s.TaskLogTail(task.ID, 5); err == nil || !strings.Contains(err.Error(), "没有日志") {
		t.Fatalf("queued only: %v", err)
	}
	run, _ := s.NextRun(sp)
	if _, _, _, err := s.TaskLogTail(task.ID, 5); err == nil || !strings.Contains(err.Error(), "不存在") {
		t.Fatalf("no log file yet: %v", err)
	}
	var evs []store.RunEvent
	for i := range 20 {
		evs = append(evs, store.RunEvent{Kind: "log", Text: "line " + string(rune('a'+i))})
	}
	if _, err := s.RunEvents(sp, run.RunID, evs); err != nil {
		t.Fatal(err)
	}
	id, state, lines, err := s.TaskLogTail(task.ID, 5)
	if err != nil || id != run.RunID || state != "running" || len(lines) != 5 || !strings.HasSuffix(lines[4], "line t") {
		t.Fatalf("tail: %s %s %v %v", id, state, lines, err)
	}
	// A log that cannot be read says so.
	path := filepath.Join(s.DataDir, "runs", run.RunID, "log.txt")
	os.Remove(path)
	os.Mkdir(path, 0o755)
	if _, _, _, err := s.TaskLogTail(task.ID, 5); err == nil || !strings.Contains(err.Error(), "读 "+run.RunID+" 的日志失败") {
		t.Fatalf("unreadable: %v", err)
	}
}
