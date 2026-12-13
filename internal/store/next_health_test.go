package store_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// T-180 C1: a queued run without a waiting text still shows in the real queue count.
func TestStatusQueuedRunsWithoutWaitingText(t *testing.T) {
	s, sp := mqSetup(t, 1)
	task, err := s.CreateTask("demo", store.NewTask{Title: "任务一", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	// The task left the states its run is runnable in, so no waiting text is computed for it.
	if err := store.ExecForTest(s, "UPDATE tasks SET state='verifying' WHERE id=?", task.ID); err != nil {
		t.Fatal(err)
	}
	st, err := s.Status("demo")
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Queued) != 0 {
		t.Fatalf("expected no waiting text, got %+v", st.Queued)
	}
	if st.QueuedRuns != 1 {
		t.Fatalf("queuedRuns = %d, want 1", st.QueuedRuns)
	}
	_ = sp
}

// T-180 C2/C3: repeated /next failures read as a dispatch problem (not an engine limit), a normal
// answer (204 included) clears it, and PM reports both the failure and the recovery once.
func TestDispatchFailingAndRecovery(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.Hello(sp, "test", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}}, nil); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "任务一", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	status := func() store.StatusSpace {
		t.Helper()
		st, err := s.Status("demo")
		if err != nil || len(st.Spaces) != 1 {
			t.Fatalf("status: %+v %v", st, err)
		}
		if st.QueuedRuns != 1 {
			t.Fatalf("queuedRuns = %d", st.QueuedRuns)
		}
		return st.Spaces[0]
	}
	if d := status().Dispatch; d.State != "unknown" || d.LastErrorAt != "未知" || d.LastOKAt != "未知" {
		t.Fatalf("nothing known yet: %+v", d)
	}

	// C3: an empty long poll (204) is a successful request.
	s.RecordNext(sp, nil)
	if d := status().Dispatch; d.State != "ok" || d.Failures != 0 || d.LastOKAt == "未知" {
		t.Fatalf("204 should count as ok: %+v", d)
	}

	// C2: the space keeps getting 500 from /next.
	boom := &store.Error{Status: 500, Code: "INTERNAL", Message: "no such column: hotfix_main"}
	for i := 0; i < store.DispatchFailAfter; i++ {
		c.add(time.Second)
		s.RecordNext(sp, boom)
	}
	ss := status()
	d := ss.Dispatch
	if d.State != "failing" || d.Failures != store.DispatchFailAfter || !strings.Contains(d.LastError, "hotfix_main") || d.LastErrorAt == "未知" {
		t.Fatalf("failing dispatch: %+v", d)
	}
	if !strings.Contains(d.Summary, "派工异常") || !strings.Contains(d.Summary, "500") || !strings.Contains(d.Summary, "不是引擎限额") {
		t.Fatalf("summary = %q", d.Summary)
	}
	for _, e := range ss.Engines {
		if strings.Contains(e, "限流") || strings.Contains(e, "limited") {
			t.Fatalf("engines must stay apart from dispatch failures: %v", ss.Engines)
		}
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	group := pmMessages(t, s, "group:demo")
	last := group[len(group)-1]
	if !strings.Contains(msgText(last), "派工异常") || !strings.Contains(msgText(last), "不是引擎限额") || strings.Contains(msgText(last), "\n") {
		t.Fatalf("dispatch notice = %q", msgText(last))
	}
	if !strings.Contains(msgDetail(last), "hotfix_main") {
		t.Fatalf("detail should keep the raw error: %q", msgDetail(last))
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if n := len(pmMessages(t, s, "group:demo")); n != len(group) {
		t.Fatalf("dispatch notice repeated: %d → %d", len(group), n)
	}

	// A normal /next answer clears the abnormal state, and PM says the queue recovered.
	s.RecordNext(sp, nil)
	if d := status().Dispatch; d.State != "ok" || d.Failures != 0 {
		t.Fatalf("recovered: %+v", d)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	after := pmMessages(t, s, "group:demo")
	if len(after) != len(group)+1 || !strings.Contains(msgText(after[len(after)-1]), "恢复") {
		t.Fatalf("recovery: %d new, last %q", len(after)-len(group), msgText(after[len(after)-1]))
	}
	_ = task
}

// A plain (non-store) error still counts as a failure with status 500.
func TestRecordNextPlainError(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.RecordNext(sp, errors.New("database is locked"))
	if h := s.Dispatch(sp); h.Failures != 1 || h.LastStatus != 500 || h.Abnormal() {
		t.Fatalf("%+v", h)
	}
}
