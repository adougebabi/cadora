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

func TestPlatformLabels(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	for _, tc := range []struct{ area, explicit, want string }{
		{"web/src/desktop", "", "技术债 PC"},
		{"web/src/mobile", "", "技术债 手机"},
		{"web/src/pages/task.tsx", "", "技术债 PC 手机"},
		{"internal/api/mobile", "", "技术债"},
		{"web/src/components", "none", "技术债"},
		{"", "both", "技术债 PC 手机"},
	} {
		task, err := s.CreateTask("demo", store.NewTask{Title: "scope " + tc.area + tc.explicit, Bot: "demo-dev-1", Areas: []string{tc.area}, Platform: tc.explicit, Labels: []string{"技术债"}})
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.Join(task.Labels, " "); got != tc.want {
			t.Errorf("%+v got %q", tc, got)
		}
	}
	id := newTask(t, s, "scope changes", "", "")
	check := func(p store.TaskPatch, want string) {
		t.Helper()
		got, err := s.UpdateTask(id, p)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Join(got.Labels, " ") != want || len(got.Flags) != 0 {
			t.Fatalf("labels %q flags %q, want %q", got.Labels, got.Flags, want)
		}
	}
	check(store.TaskPatch{Areas: new([]string{"pc", "mobile"})}, "PC 手机")
	check(store.TaskPatch{Labels: new([]string{"bug", "手机", "PC"})}, "bug 手机 PC")
	check(store.TaskPatch{Platform: new("手机")}, "bug 手机")
	check(store.TaskPatch{Areas: new([]string{"server"})}, "bug")
	check(store.TaskPatch{Platform: new("pc")}, "bug PC")
	check(store.TaskPatch{Labels: new([]string{"bug"}), Areas: new([]string{"mobile"})}, "bug")
	check(store.TaskPatch{Platform: new("both")}, "bug")
	check(store.TaskPatch{Labels: new([]string{"手机"})}, "手机")
	check(store.TaskPatch{Areas: new([]string{"desktop"})}, "手机")
}
