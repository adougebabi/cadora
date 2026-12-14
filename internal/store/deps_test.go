package store_test

import (
	"errors"
	"strings"
	"testing"

	"cadora/internal/store"
)

func countTasks(t *testing.T, s *store.Store) int {
	t.Helper()
	var n int
	if err := store.QueryRowForTest(s, "SELECT count(*) FROM tasks").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// T-309 C1: a title that names exactly one task is stored as that task's ID,
// including a sibling created earlier in the same dispatch.
func TestDepsTitleStoredAsID(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	up, err := s.CreateTask("demo", store.NewTask{Title: "按 bot 计算保底份额与机动槽", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "派工按份额", Bot: "demo-dev-1", Deps: []string{" 按 bot 计算保底份额与机动槽 ", up.ID}})
	if err != nil {
		t.Fatal(err)
	}
	if len(task.Deps) != 1 || task.Deps[0] != up.ID {
		t.Fatalf("deps = %q, want [%s]", task.Deps, up.ID)
	}
	tasks, err := s.CreateTasks("demo", "份额批次", []store.NewTask{
		{Title: "存储层", Bot: "demo-dev-1"},
		{Title: "接口层", Bot: "demo-dev-1", Deps: []string{"存储层"}},
		{Title: "界面层", Bot: "demo-dev-1", Deps: []string{"接口层", "存储层"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := tasks[1].Deps; len(got) != 1 || got[0] != tasks[0].ID {
		t.Fatalf("sibling deps = %q", got)
	}
	if got := tasks[2].Deps; len(got) != 2 || got[0] != tasks[1].ID || got[1] != tasks[0].ID {
		t.Fatalf("sibling deps = %q", got)
	}
	var titles int
	if err := store.QueryRowForTest(s, "SELECT count(*) FROM tasks t, json_each(t.deps) j WHERE NOT EXISTS (SELECT 1 FROM tasks x WHERE x.id=j.value)").Scan(&titles); err != nil || titles != 0 {
		t.Fatalf("deps that are not task IDs: %d %v", titles, err)
	}
}

// T-309 C2: an unknown ID, a missing title or an ambiguous title fails the
// whole request, names the entry, and stores neither task nor dependency.
func TestDepsUnresolvedFailsWholeRequest(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	for _, title := range []string{"重名", "重名"} {
		if _, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"}); err != nil {
			t.Fatal(err)
		}
	}
	before := countTasks(t, s)
	for _, dep := range []string{"T-new-1", "没有这个任务", "重名"} {
		_, err := s.CreateTasks("demo", "批次", []store.NewTask{
			{Title: "先建的", Bot: "demo-dev-1"},
			{Title: "后建的", Bot: "demo-dev-1", Deps: []string{"先建的", dep}},
		})
		var se *store.Error
		if !errors.As(err, &se) || se.Status != 400 || !strings.Contains(se.Message, "「"+dep+"」") {
			t.Fatalf("%s: err = %v", dep, err)
		}
		if got := countTasks(t, s); got != before {
			t.Fatalf("%s: %d tasks after a failed request, want %d", dep, got, before)
		}
	}
	// A forward reference to a later sibling is not resolvable yet either.
	if _, err := s.CreateTasks("demo", "批次", []store.NewTask{
		{Title: "甲", Bot: "demo-dev-1", Deps: []string{"乙"}},
		{Title: "乙", Bot: "demo-dev-1"},
	}); err == nil || countTasks(t, s) != before {
		t.Fatalf("forward reference: %v", err)
	}
}

// T-309 C4: once the migration rewrites a stored title to the upstream ID and
// that upstream is done, the task leaves the dependency wait and is dispatched.
func TestDepsMigrationReleasesWaitingTask(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	up, err := s.CreateTask("demo", store.NewTask{Title: "按 bot 计算保底份额与机动槽", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ExecForTest(s, "UPDATE tasks SET state='done' WHERE id=?", up.ID); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "派工按份额", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	// The legacy row: the upstream title instead of its ID.
	if err := store.ExecForTest(s, `UPDATE tasks SET deps='["按 bot 计算保底份额与机动槽"]' WHERE id=?`, task.ID); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, task.ID); !strings.Contains(got, "上游「按 bot 计算保底份额与机动槽」不存在") {
		t.Fatalf("before migration: %q", got)
	}
	if err := store.ExecForTest(s, store.MigrationForTest(49)); err != nil {
		t.Fatal(err)
	}
	got, err := s.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Deps) != 1 || got.Deps[0] != up.ID || got.QueueWait == "dependency" || strings.Contains(got.Waiting, "完成后自动重试") {
		t.Fatalf("after migration: %+v", got)
	}
	s.AssignSpace("demo", sp)
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != task.ID {
		t.Fatalf("next: %+v %v", spec, err)
	}
}

func TestDependencyErrorClearsOnCorrection(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	up, err := s.CreateTask("demo", store.NewTask{Title: "上游", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	down, err := s.CreateTask("demo", store.NewTask{Title: "下游", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ deps, kind, reason string }{
		{`[""]`, "dependency_error", "上游编号为空"},
		{`["` + up.ID + `","T-new-1"," 原标题 "]`, "dependency_error", "上游「T-new-1」不存在，上游「 原标题 」不存在"},
		{`["` + up.ID + `"]`, "dependency", "依赖 " + up.ID + "，完成后自动重试"},
	} {
		if err := store.ExecForTest(s, "UPDATE tasks SET deps=? WHERE id=?", tc.deps, down.ID); err != nil {
			t.Fatal(err)
		}
		got, err := s.Task(down.ID)
		if err != nil || got.QueueWait != tc.kind || !strings.Contains(got.Waiting, tc.reason) || got.QueueRank != 0 {
			t.Fatalf("task %+v %v", got, err)
		}
		st, err := s.Status("demo")
		if err != nil {
			t.Fatal(err)
		}
		if tc.kind == "dependency_error" {
			if len(st.DependencyErrors) != 1 || st.DependencyErrors[0].Waiting != got.Waiting || strings.Contains(got.Waiting, "自动重试") {
				t.Fatal(st.DependencyErrors)
			}
			for _, q := range st.Queued {
				if q.Task == down.ID || q.Task == "" {
					t.Fatal(st.Queued)
				}
			}
		} else if len(st.DependencyErrors) != 0 {
			t.Fatal(st.DependencyErrors)
		}
	}
}
