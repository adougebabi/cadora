package store_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/store"
)

// C1, C2: labels are set on create and edit (presets and custom), and come back on list, detail and queue.
func TestTaskLabels(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	plain := newTask(t, s, "no labels", "", "")
	task, err := s.Task(plain)
	if err != nil || task.Labels == nil || len(task.Labels) != 0 {
		t.Fatalf("a task without labels must have an empty array: %+v err=%v", task, err)
	}
	if b, _ := json.Marshal(task); !json.Valid(b) || !strings.Contains(string(b), `"labels":[]`) {
		t.Fatalf("labels must be [] in JSON: %s", b)
	}

	created, err := s.CreateTask("demo", store.NewTask{Title: "labeled", Bot: "demo-dev-1",
		Labels: []string{" BUG ", "体验", "bug", "", "  性能  回归 "}})
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"bug", "体验", "性能 回归"}; !reflect.DeepEqual(created.Labels, want) {
		t.Fatalf("labels = %q, want %q", created.Labels, want)
	}

	tasks, _ := s.Tasks("demo")
	for _, x := range tasks {
		if x.Labels == nil {
			t.Fatalf("list must carry a labels array: %+v", x)
		}
		if x.ID == created.ID && len(x.Labels) != 3 {
			t.Fatalf("list labels = %q", x.Labels)
		}
	}
	q, _ := s.Queue("demo")
	for _, e := range q {
		if e.Labels == nil || (e.ID == created.ID && len(e.Labels) != 3) {
			t.Fatalf("queue labels: %+v", e)
		}
	}

	// Editing replaces the labels; leaving them out keeps them; [] clears them.
	next := []string{"技术债", "新功能"}
	if got, err := s.UpdateTask(created.ID, store.TaskPatch{Labels: &next}); err != nil || !reflect.DeepEqual(got.Labels, next) {
		t.Fatalf("update labels = %+v err=%v", got, err)
	}
	high := "high"
	if got, _ := s.UpdateTask(created.ID, store.TaskPatch{Priority: &high}); !reflect.DeepEqual(got.Labels, next) {
		t.Fatalf("a priority change must keep the labels: %q", got.Labels)
	}
	none := []string{}
	if got, _ := s.UpdateTask(created.ID, store.TaskPatch{Labels: &none}); got.Labels == nil || len(got.Labels) != 0 {
		t.Fatalf("[] must clear the labels: %q", got.Labels)
	}

	// Limits.
	long := []string{"这是一个特别特别特别特别特别特别长的标签名字"}
	if _, err := s.UpdateTask(created.ID, store.TaskPatch{Labels: &long}); err == nil {
		t.Fatal("a label over 20 characters must be refused")
	}
	many := []string{"a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "many", Bot: "demo-dev-1", Labels: many}); err == nil {
		t.Fatal("more than 10 labels must be refused")
	}

	// The picker offers presets plus the custom labels in use.
	next = []string{"性能 回归", "bug"}
	s.UpdateTask(created.ID, store.TaskPatch{Labels: &next})
	ch, err := s.Labels("demo")
	if err != nil || len(ch.Presets) != 5 || !reflect.DeepEqual(ch.Custom, []string{"性能 回归"}) {
		t.Fatalf("label choices = %+v err=%v", ch, err)
	}
}
