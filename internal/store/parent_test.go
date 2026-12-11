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
