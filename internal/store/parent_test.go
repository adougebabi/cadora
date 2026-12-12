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
	if id != "T-1" || children[1].ParentID != id || children[0].QueuePos != 2 || children[1].QueuePos != 1 {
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
	for i := 1; i >= 0; i-- {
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
		if err != nil || (got.State == "done") != (i == 0) {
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
