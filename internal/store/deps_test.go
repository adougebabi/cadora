package store_test

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

func depsOf(t *testing.T, s *store.Store, id string) string {
	t.Helper()
	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Join(task.Deps, ",")
}

// A batch names its own tasks by position or title (they have no ids yet); those become real ids.
func TestCreateTasksResolvesBatchDeps(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	tasks, err := s.CreateTasks("demo", "额度分派", []store.NewTask{
		{Title: "按 bot 计算保底份额", Bot: "demo-dev-1"},
		{Title: "额度用完释放槽位", Bot: "demo-dev-1", Deps: []string{"#1"}},
		{Title: "看板显示槽位", Bot: "demo-dev-1", Deps: []string{"T-new-1", "额度用完释放槽位"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	a, b, c := tasks[0].ID, tasks[1].ID, tasks[2].ID
	if got := depsOf(t, s, b); got != a {
		t.Fatalf("%s deps = %q, want %s", b, got, a)
	}
	if got := depsOf(t, s, c); got != a+","+b {
		t.Fatalf("%s deps = %q, want %s,%s", c, got, a, b)
	}
}

// A dependency that names no task is refused, and nothing of the batch is created.
func TestCreateTasksRefusesDanglingDeps(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	before, _ := s.Tasks("demo")
	_, err := s.CreateTasks("demo", "额度分派", []store.NewTask{
		{Title: "按 bot 计算保底份额", Bot: "demo-dev-1"},
		{Title: "额度用完释放槽位", Bot: "demo-dev-1", Deps: []string{"一个不存在的任务"}},
	})
	if err == nil || !strings.Contains(err.Error(), "一个不存在的任务") || !strings.Contains(err.Error(), "#1") {
		t.Fatalf("err = %v", err)
	}
	if after, _ := s.Tasks("demo"); len(after) != len(before) {
		t.Fatalf("tasks %d → %d: a refused batch left tasks behind", len(before), len(after))
	}
}

// T-238: tasks already stuck on a title or placeholder dependency are repaired by the patrol itself,
// told once in plain words, and never handed to the person as a command to run.
func TestPatrolRepairsDanglingDeps(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	tasks, err := s.CreateTasks("demo", "API 引擎多实例", []store.NewTask{
		{Title: "实例存储", Bot: "demo-dev-1"},
		{Title: "实例管理接口", Bot: "demo-dev-1"},
		{Title: "设置页多实例", Bot: "demo-dev-1"},
		{Title: "按配额分派", Bot: "demo-dev-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	store1, api, page, quota := tasks[0].ID, tasks[1].ID, tasks[2].ID, tasks[3].ID
	for id, deps := range map[string]string{
		api:   `["T-new-1"]`,        // placeholder: the earlier tasks of the batch
		page:  `["实例管理接口"]`,         // title of a sibling
		quota: `["早就没有的任务","实例存储"]`, // nothing / title
	} {
		if err := store.ExecForTest(s, "UPDATE tasks SET deps=? WHERE id=?", deps, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	if got := depsOf(t, s, api); got != store1 {
		t.Fatalf("%s deps = %q, want %s", api, got, store1)
	}
	if got := depsOf(t, s, page); got != api {
		t.Fatalf("%s deps = %q, want %s", page, got, api)
	}
	if got := depsOf(t, s, quota); got != store1 {
		t.Fatalf("%s deps = %q, want %s", quota, got, store1)
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	msgs, _ := s.Messages("pm:demo")
	fixed := 0
	for _, m := range msgs {
		text, _ := m.Body["text"].(string)
		if strings.Contains(text, "需要你运行") && strings.Contains(text, "依赖") {
			t.Fatalf("handed to the person as a command: %s", text)
		}
		if strings.Contains(text, "已经改好") {
			fixed++
			if d, _ := m.Body["detail"].(string); !strings.Contains(d, "早就没有的任务") || !strings.Contains(d, "去掉了") {
				t.Fatalf("detail = %q", d)
			}
		}
	}
	if fixed != 1 {
		t.Fatalf("repair told %d times, want once", fixed)
	}
}

// SetDeps takes only real tasks of the project and refuses a cycle.
func TestSetDeps(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	a, _ := s.CreateTask("demo", store.NewTask{Title: "甲", Bot: "demo-dev-1"})
	b, _ := s.CreateTask("demo", store.NewTask{Title: "乙", Bot: "demo-dev-1", Deps: []string{a.ID}})
	if err := s.SetDeps(a.ID, []string{b.ID}); err == nil || !strings.Contains(err.Error(), "循环") {
		t.Fatalf("cycle accepted: %v", err)
	}
	if err := s.SetDeps(b.ID, []string{"T-new-1"}); err == nil {
		t.Fatal("a dependency on nothing accepted")
	}
	if err := s.SetDeps(b.ID, nil); err != nil || depsOf(t, s, b.ID) != "" {
		t.Fatalf("clear: %v, deps = %q", err, depsOf(t, s, b.ID))
	}
}
