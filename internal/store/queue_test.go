package store_test

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// queueIDs is the project's queue as "id(priority)" in order.
func queueIDs(t *testing.T, s *store.Store, project string) string {
	t.Helper()
	q, err := s.Queue(project)
	if err != nil {
		t.Fatal(err)
	}
	parts := make([]string, len(q))
	for i, e := range q {
		if e.QueuePos != i+1 {
			t.Fatalf("queue positions must be 1..n: %+v", q)
		}
		parts[i] = e.ID + "(" + e.Priority[:1] + ")"
	}
	return strings.Join(parts, " ")
}

func newTask(t *testing.T, s *store.Store, title, priority, size string) string {
	t.Helper()
	task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1", Priority: priority, Size: size})
	if err != nil {
		t.Fatal(err)
	}
	return task.ID
}

func TestQueueInsertByPriority(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	steps := []struct{ priority, want string }{
		{"medium", "T-1(m)"},
		{"low", "T-1(m) T-2(l)"},
		{"high", "T-3(h) T-1(m) T-2(l)"},
		// C2: within a priority, older tasks run first.
		{"medium", "T-3(h) T-1(m) T-4(m) T-2(l)"},
		{"high", "T-3(h) T-5(h) T-1(m) T-4(m) T-2(l)"},
		{"low", "T-3(h) T-5(h) T-1(m) T-4(m) T-2(l) T-6(l)"},
		// C4: no priority given is medium.
		{"", "T-3(h) T-5(h) T-1(m) T-4(m) T-7(m) T-2(l) T-6(l)"},
	}
	for i, st := range steps {
		newTask(t, s, "task", st.priority, "")
		got := queueIDs(t, s, "demo")
		t.Logf("insert %-6s → %s", "<"+st.priority+">", got)
		if got != st.want {
			t.Fatalf("step %d: queue = %s, want %s", i+1, got, st.want)
		}
	}
}

func TestQueuePriorityAndSizeDefaults(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	id := newTask(t, s, "with values", "high", "large")
	got, err := s.Task(id)
	if err != nil || got.Priority != "high" || got.Size != "large" || got.QueuePos != 1 {
		t.Fatalf("C1: %v %+v", err, got)
	}
	id = newTask(t, s, "defaults", "", "")
	got, _ = s.Task(id)
	if got.Priority != "medium" || got.Size != "medium" || got.QueuePos != 2 {
		t.Fatalf("C4: %+v", got)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "bad", Bot: "demo-dev-1", Priority: "urgent"}); err == nil {
		t.Fatal("unknown priority must be refused")
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "bad", Bot: "demo-dev-1", Size: "huge"}); err == nil {
		t.Fatal("unknown size must be refused")
	}
}

func TestQueueMoveSticks(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	for _, p := range []string{"low", "medium", "high"} {
		newTask(t, s, "task", p, "")
	}
	t.Logf("start           → %s", queueIDs(t, s, "demo"))
	// C3: move to place k returns the whole queue, and reading it again agrees.
	q, err := s.MoveTask("T-1", 1)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, e := range q {
		ids = append(ids, e.ID)
	}
	if strings.Join(ids, " ") != "T-1 T-3 T-2" {
		t.Fatalf("move T-1 to 1: %v", ids)
	}
	t.Logf("move T-1 → 1    → %s", queueIDs(t, s, "demo"))
	if got := queueIDs(t, s, "demo"); got != "T-1(l) T-3(h) T-2(m)" {
		t.Fatalf("read after move: %s", got)
	}
	if task, _ := s.Task("T-2"); task.QueuePos != 3 {
		t.Fatalf("task detail must show the same place: %+v", task)
	}
	// The manual order is not undone: new tasks and priority changes leave it alone.
	newTask(t, s, "task", "high", "")
	t.Logf("insert <high>   → %s", queueIDs(t, s, "demo"))
	if got := queueIDs(t, s, "demo"); got != "T-1(l) T-3(h) T-4(h) T-2(m)" {
		t.Fatalf("after a new high task: %s", got)
	}
	high := "high"
	if _, err := s.UpdateTask("T-2", store.TaskPatch{Priority: &high}); err != nil {
		t.Fatal(err)
	}
	if got := queueIDs(t, s, "demo"); got != "T-1(l) T-2(h) T-3(h) T-4(h)" {
		t.Fatalf("priority edits must preserve the manual slot: %s", got)
	}
	// Past the end goes to the end; the middle works too.
	if _, err := s.MoveTask("T-1", 99); err != nil {
		t.Fatal(err)
	}
	t.Logf("move T-1 → 99   → %s", queueIDs(t, s, "demo"))
	if _, err := s.MoveTask("T-2", 2); err != nil {
		t.Fatal(err)
	}
	t.Logf("move T-2 → 2    → %s", queueIDs(t, s, "demo"))
	if got := queueIDs(t, s, "demo"); got != "T-3(h) T-2(h) T-4(h) T-1(l)" {
		t.Fatalf("moves: %s", got)
	}
	if _, err := s.MoveTask("T-2", 0); err == nil {
		t.Fatal("position 0 must be refused")
	}
	if _, err := s.MoveTask("T-404", 1); err == nil {
		t.Fatal("unknown task must be refused")
	}
}

func TestQueueLeavesOutClosedTasks(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	newTask(t, s, "a", "", "")
	newTask(t, s, "b", "", "")
	newTask(t, s, "c", "", "")
	if _, err := s.TaskAction("T-2", "cancel"); err != nil {
		t.Fatal(err)
	}
	if got := queueIDs(t, s, "demo"); got != "T-1(m) T-3(m)" {
		t.Fatalf("canceled task must leave the queue: %s", got)
	}
	if task, _ := s.Task("T-2"); task.QueuePos != 0 {
		t.Fatalf("canceled task has no place: %+v", task)
	}
	if task, _ := s.Task("T-3"); task.QueuePos != 2 {
		t.Fatalf("places close up: %+v", task)
	}
	if _, err := s.MoveTask("T-2", 1); err == nil {
		t.Fatal("a canceled task cannot be moved")
	}
}

func TestSchedulerFollowsQueue(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	newTask(t, s, "first", "", "")
	newTask(t, s, "second", "", "")
	// Pin the later task and check actual dispatch.
	if _, err := s.MoveTask("T-2", 1); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != "T-2" {
		t.Fatalf("next run must follow the queue: %v %+v", err, run)
	}
}

// T-165 C1, C2, C5, C6: interleaved siblings form a group, and an explicit
// move survives both reassignment and new arrivals.
func TestQueueSiblingGroupsAndManualSlot(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	kids, err := s.CreateTasks("demo", "队列", []store.NewTask{{Title: "第一步", Bot: "demo-dev-1"}, {Title: "第二步", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	other := newTask(t, s, "独立任务", "medium", "")
	last := newTask(t, s, "第三步", "medium", "")
	child, err := s.UpdateTask(last, store.TaskPatch{ParentID: &kids[0].ParentID})
	if err != nil || child.QueueRank != 3 || child.QueueReason != "中优先级 · T-1 第 3 步" {
		t.Fatalf("group: %+v %v", child, err)
	}
	if got := queueIDs(t, s, "demo"); got != "T-2(m) T-3(m) T-5(m) T-4(m)" {
		t.Fatal(got)
	}
	if _, err := s.MoveTask(other, 2); err != nil {
		t.Fatal(err)
	}
	newTask(t, s, "紧急任务", "high", "")
	empty := ""
	if _, err := s.UpdateTask(last, store.TaskPatch{ParentID: &empty}); err != nil {
		t.Fatal(err)
	}
	if got := queueIDs(t, s, "demo"); got != "T-6(h) T-4(m) T-2(m) T-3(m) T-5(m)" {
		t.Fatal(got)
	}
	if moved, err := s.Task(other); err != nil || moved.QueueReason != "手动调整顺序" {
		t.Fatalf("manual: %+v %v", moved, err)
	}
}
