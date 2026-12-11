package store

import (
	"strings"
	"testing"
)

// A ready task without any queued run would never start: the sweep queues one.
func TestSweepRequeuesOrphanedReadyTasks(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "box", 1, nil, Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	task, err := s.CreateTask("demo", NewTask{Title: "A", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	s.db.Exec("DELETE FROM runs WHERE task_id=?", task.ID)
	if got, _ := s.Task(task.ID); !strings.Contains(got.Waiting, "没有排队中的运行") {
		t.Fatalf("orphan: %q", got.Waiting)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatal("nothing queued yet")
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if run, _ := s.NextRun(sp); run == nil || run.TaskID != task.ID {
		t.Fatalf("after sweep: %+v", run)
	}
}
