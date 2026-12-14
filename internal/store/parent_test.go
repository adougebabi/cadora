package store_test

import (
	"testing"

	"cadora/internal/store"
)

func TestSubTasks(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	parent, err := s.CreateTask("demo", store.NewTask{Title: "Parent", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	child, err := s.CreateTask("demo", store.NewTask{Title: "Child", Bot: "demo-dev-1", Parent: parent.ID})
	if err != nil {
		t.Fatal(err)
	}
	if child.ParentID != parent.ID {
		t.Fatalf("parentId = %q, want %q", child.ParentID, parent.ID)
	}
	if got, _ := s.Task(parent.ID); got.ParentID != "" {
		t.Fatalf("parent got parentId %q", got.ParentID)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "Grandchild", Bot: "demo-dev-1", Parent: child.ID}); err == nil {
		t.Fatal("a sub-task of a sub-task must be rejected")
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "Orphan", Bot: "demo-dev-1", Parent: "T-999"}); err == nil {
		t.Fatal("an unknown parent must be rejected")
	}
}

func TestDispatchParentLifecycle(t *testing.T) {
	s, sp := mqSetup(t, 1)
	inputs := []store.NewTask{{Title: "修复看板拖动", Bot: "demo-dev-1"}, {Title: "调整看板排序", Bot: "demo-dev-1"}}
	children, err := s.CreateTasks("demo", "", inputs)
	if err != nil {
		t.Fatal(err)
	}
	id := children[0].ParentID
	if id != "T-1" || children[1].ParentID != id || children[0].QueuePos != 1 || children[1].QueuePos != 2 {
		t.Fatalf("batch: %+v", children)
	}
	parent, err := s.Task(id)
	if err != nil || parent.Kind != "parent" || parent.Title != "看板改进" || parent.BotID != "" || parent.QueuePos != 0 {
		t.Fatalf("container: %+v %v", parent, err)
	}
	if q, err := s.Queue("demo"); err != nil || len(q) != 2 {
		t.Fatalf("queue: %+v %v", q, err)
	}
	if _, err := s.ReassignTask(id, "demo-dev-1"); err == nil {
		t.Fatal("assigned a container")
	}
	if _, err := s.MoveTask(id, 1); err == nil {
		t.Fatal("moved a container")
	}
	if _, err := s.TaskAction(id, "retry"); err == nil {
		t.Fatal("retried a container")
	}
	for i := range children {
		ver := devToVerify(t, s, sp, children[i].ID)
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.TaskAction(children[i].ID, "merge"); err != nil {
			t.Fatal(err)
		}
		run := next(t, s, sp, "integrate", children[i].ID)
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"}); err != nil {
			t.Fatal(err)
		}
		got, err := s.Task(id)
		if err != nil || (got.State == "done") != (i == len(children)-1) {
			t.Fatalf("after child %d: %+v %v", i, got, err)
		}
	}
	if runs, err := s.Runs(id); err != nil || len(runs) != 0 {
		t.Fatalf("container ran: %+v %v", runs, err)
	}
	more, err := s.CreateTasks("demo", " 看板改进 ", inputs)
	if err != nil || more[0].ParentID != id {
		t.Fatalf("repeated dispatch: %+v %v", more, err)
	}
	if got, err := s.Task(id); err != nil || got.State == "done" {
		t.Fatalf("not reopened: %+v %v", got, err)
	}
}

func TestDispatchParentRollback(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	_, err := s.CreateTasks("demo", "批次", []store.NewTask{{Title: "A", Bot: "demo-dev-1"}, {Title: "B", Bot: "demo-dev-1", DesignTask: "T-999"}})
	if err == nil {
		t.Fatal("invalid design accepted")
	}
	if tasks, err := s.Tasks("demo"); err != nil || len(tasks) != 0 {
		t.Fatalf("partial batch: %+v %v", tasks, err)
	}
}

func TestDispatchParentTopicAndReuse(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	inputs := []store.NewTask{{Title: "看板拖动排序", Bot: "demo-dev-1"}, {Title: "聊天粘贴图片", Bot: "demo-dev-1"}}
	batch, err := s.CreateTasks("demo", "", inputs)
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.Task(batch[0].ParentID)
	if err != nil || p.Title != "交互优化批次" {
		t.Fatalf("topic: %+v %v", p, err)
	}
	inputs[0], inputs[1] = inputs[1], inputs[0]
	again, err := s.CreateTasks("demo", "", inputs)
	if err != nil || again[0].ParentID != p.ID {
		t.Fatalf("retry: %+v %v", again, err)
	}
	extra, err := s.CreateTasks("demo", p.Title, inputs[:1])
	if err != nil || extra[0].ParentID != p.ID {
		t.Fatalf("append: %+v %v", extra, err)
	}
}

// mergeChild takes a sub-task through dev, verify and merge.
func mergeChild(t *testing.T, s *store.Store, sp, id string) {
	t.Helper()
	ver := devToVerify(t, s, sp, id)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TaskAction(id, "merge"); err != nil {
		t.Fatal(err)
	}
	run := next(t, s, sp, "integrate", id)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"}); err != nil {
		t.Fatal(err)
	}
}

func noOpenDecision(t *testing.T, s *store.Store, id string) {
	t.Helper()
	ds, err := s.Decisions("open")
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range ds {
		if d.TaskID == id {
			t.Fatalf("%s must not have a decision card: %+v", id, d)
		}
	}
}

// T-138 C1: a task that got sub-tasks while its own run was going (T-102) leaves dev and verify; the late
// "task branch missing" result of its verify run neither fails it nor makes a decision card.
func TestContainerLeavesVerify(t *testing.T) {
	s, sp := mqSetup(t, 1)
	group, _ := s.CreateTask("demo", store.NewTask{Title: "群聊改版", Bot: "demo-dev-1"})
	dev := next(t, s, sp, "dev", group.ID)
	if err := s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "没有改动"}); err != nil {
		t.Fatal(err)
	}
	ver, _ := s.NextRun(sp)
	kids, err := s.CreateTasks("demo", "", []store.NewTask{{Title: "子任务一", Bot: "demo-dev-1", Parent: group.ID}, {Title: "子任务二", Bot: "demo-dev-1", Parent: group.ID}})
	if err != nil {
		t.Fatal(err)
	}
	if ver != nil {
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "failed", Summary: "准备验收失败：任务分支 cadora/" + group.ID + " 不存在（开发还没推送过）"}); err != nil {
			t.Fatal(err)
		}
	}
	got := state(t, s, group.ID)
	if got.Kind != "parent" || got.State != "triage" {
		t.Fatalf("container: kind %s state %s", got.Kind, got.State)
	}
	noOpenDecision(t, s, group.ID)
	for i := 0; i < 4; i++ {
		r, _ := s.NextRun(sp)
		if r == nil {
			break
		}
		if r.TaskID == group.ID {
			t.Fatalf("a container must not run: %+v", r)
		}
		s.FinishRun(sp, r.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true, Commits: 1, HeadSHA: "abc1234"})
	}
	_ = kids
}

// T-138 C2, C3: the container stays in progress without a card until every sub-task is merged, then it is done.
func TestContainerDoneWhenAllMerged(t *testing.T) {
	s, sp := mqSetup(t, 1)
	kids, err := s.CreateTasks("demo", "批次", []store.NewTask{{Title: "A", Bot: "demo-dev-1"}, {Title: "B", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	id := kids[0].ParentID
	mergeChild(t, s, sp, kids[0].ID)
	if got := state(t, s, id); got.State != "triage" {
		t.Fatalf("one of two merged: %s", got.State)
	}
	noOpenDecision(t, s, id)
	mergeChild(t, s, sp, kids[1].ID)
	if got := state(t, s, id); got.State != "done" {
		t.Fatalf("all merged: %s", got.State)
	}
	if runs, _ := s.Runs(id); len(runs) != 0 {
		t.Fatalf("container ran: %+v", runs)
	}
}

func TestContainerCompletesWithCanceledChild(t *testing.T) {
	s, sp := mqSetup(t, 1)
	kids, err := s.CreateTasks("demo", "批次", []store.NewTask{{Title: "A", Bot: "demo-dev-1"}, {Title: "B", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	id := kids[0].ParentID
	if _, err := s.TaskAction(kids[0].ID, "cancel"); err != nil {
		t.Fatal(err)
	}

	if got := state(t, s, id); got.State != "triage" {
		t.Fatalf("unfinished sibling must keep it open: %s", got.State)
	}
	noOpenDecision(t, s, id)
	reps, err := s.PendingReports()
	if err != nil {
		t.Fatal(err)
	}
	var found *store.Report
	for i := range reps {
		if reps[i].TaskID == id {
			found = &reps[i]
		}
		if reps[i].TaskID == kids[0].ID {
			t.Fatalf("the sub-task is told with its container: %+v", reps[i])
		}
	}
	if found == nil || found.Key != "children:"+kids[0].ID+"=canceled" || found.Conversation != "pm:demo" {
		t.Fatalf("container report: %+v", reps)
	}
	if err := s.MarkReported(id, found.Key); err != nil {
		t.Fatal(err)
	}
	if reps, _ := s.PendingReports(); len(reps) != 0 {
		t.Fatalf("told once: %+v", reps)
	}
	mergeChild(t, s, sp, kids[1].ID)
	if got := state(t, s, id); got.State != "done" {
		t.Fatalf("mixed terminal children: %s", got.State)
	}
}

// T-138 C5: skipping or closing the container's card leaves its sub-tasks and their flow alone.
func TestContainerSkipLeavesChildren(t *testing.T) {
	s, sp := mqSetup(t, 1)
	kids, err := s.CreateTasks("demo", "批次", []store.NewTask{{Title: "A", Bot: "demo-dev-1"}, {Title: "B", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	id := kids[0].ParentID
	if _, err := s.TaskAction(id, "skip"); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, id); got.State != "triage" {
		t.Fatalf("skip keeps it following its sub-tasks: %s", got.State)
	}
	for _, k := range kids {
		if got := state(t, s, k.ID); got.State != "ready" {
			t.Fatalf("%s changed: %s", k.ID, got.State)
		}
	}
	if _, err := s.TaskAction(id, "cancel"); err != nil {
		t.Fatal(err)
	}
	for _, k := range kids {
		if got := state(t, s, k.ID); got.State != "ready" {
			t.Fatalf("%s changed: %s", k.ID, got.State)
		}
	}
	mergeChild(t, s, sp, kids[0].ID)
	mergeChild(t, s, sp, kids[1].ID)
	if got := state(t, s, id); got.State != "canceled" {
		t.Fatalf("a closed container stays closed: %s", got.State)
	}
}

func TestAllCanceledChildrenCompleteContainer(t *testing.T) {
	s, _ := mqSetup(t, 1)
	kids, err := s.CreateTasks("demo", "头像", []store.NewTask{{Title: "A", Bot: "demo-dev-1"}, {Title: "B", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	id := kids[0].ParentID
	if _, err := s.TaskActionWithReason(kids[0].ID, "cancel", "pm", " 改用分层头像 "); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, kids[0].ID); got.ParkedReason != "改用分层头像" {
		t.Fatal(got.ParkedReason)
	}
	if got := state(t, s, id); got.State != "triage" {
		t.Fatal(got.State)
	}
	if _, err := s.TaskAction(kids[1].ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	if got := state(t, s, id); got.State != "done" {
		t.Fatal(got.State)
	}
	noOpenDecision(t, s, id)
}
