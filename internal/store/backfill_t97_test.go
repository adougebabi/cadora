package store

import (
	"fmt"
	"reflect"
	"testing"

	"cadora/internal/model"
)

func TestBackfillT97(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/demo.git", "main"); err != nil {
		t.Fatal(err)
	}
	for n := 78; n <= 93; n++ {
		id := fmt.Sprintf("T-%d", n)
		state := "ready"
		if n >= 90 {
			state = "done"
		}
		_, err := s.db.Exec(`INSERT INTO tasks(id,project_id,kind,title,state,updated,queue_pos,brief,deps,labels)
			VALUES(?,'demo','dev',?,?,?,?,'原内容','["T-77"]','["UI","修复"]')`, id, "任务"+id, state, n, 94-n)
		if err != nil {
			t.Fatal(err)
		}
	}
	snapshot := func() map[string]model.Task {
		t.Helper()
		tasks, err := s.Tasks("demo")
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]model.Task{}
		for _, task := range tasks {
			out[task.ID] = task
		}
		return out
	}
	// A conflict at the end of the second batch must roll back both batches.
	if _, err := s.db.Exec("UPDATE tasks SET parent_id='T-93' WHERE id='T-92'"); err != nil {
		t.Fatal(err)
	}
	conflict := snapshot()
	if err := s.BackfillT97("demo"); err == nil || !reflect.DeepEqual(snapshot(), conflict) {
		t.Fatal("conflicting parent must abort without changes")
	}
	if _, err := s.db.Exec("UPDATE tasks SET parent_id='' WHERE id='T-92'"); err != nil {
		t.Fatal(err)
	}
	before := snapshot()
	if err := s.BackfillT97("demo"); err != nil {
		t.Fatal(err)
	}
	after := snapshot()
	first, second := after["T-79"].ParentID, after["T-90"].ParentID
	if len(after) != len(before)+2 || first == second || after[first].Title != "交互优化批次" || after[second].Title != "加载失败与请求风暴修复" {
		t.Fatalf("unexpected parent cards: %q, %q", first, second)
	}
	for id, state := range map[string]string{first: "triage", second: "done"} {
		p := after[id]
		if p.Kind != "parent" || p.ParentID != "" || p.QueuePos != 0 || p.State != state {
			t.Fatalf("invalid parent: %+v", p)
		}
	}
	for n := 78; n <= 93; n++ {
		id := fmt.Sprintf("T-%d", n)
		want := before[id]
		switch {
		case n >= 79 && n <= 89:
			want.ParentID = first
		case n >= 90 && n <= 92:
			want.ParentID = second
		}
		if !reflect.DeepEqual(after[id], want) {
			t.Fatalf("%s: got %+v, want %+v", id, after[id], want)
		}
	}
	if err := s.BackfillT97("demo"); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(snapshot(), after) {
		t.Fatal("retry changed tasks")
	}
}
