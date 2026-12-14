package store

import (
	"testing"

	"cadora/internal/model"
)

// A concurrent verification can finish between queries used to build the task detail.
// Each response must contain either the old criteria and result or the new pair.
func TestTaskAcceptanceSnapshot(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///demo", "main"); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", NewTask{Bot: "demo-dev-1", Title: "Hello", Criteria: []model.Criterion{{Text: "Hello"}}})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	stop := make(chan struct{})
	go func() {
		for i := 0; ; i++ {
			select {
			case <-stop:
				done <- nil
				return
			default:
			}
			status, state := "pass", "passed"
			if i%2 == 1 {
				status, state = "fail", "failed"
			}
			_, err := s.db.Exec(`UPDATE tasks SET criteria=json_set(criteria,'$[0].status',?), acceptance=json_object('state',?) WHERE id=?`, status, state, task.ID)
			if err != nil {
				done <- err
				return
			}
		}
	}()
	defer func() {
		close(stop)
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	for range 30 {
		got, err := s.Task(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		if a := got.AcceptanceResult; a != nil && got.Criteria[0].Status+"ed" != a.State {
			t.Fatalf("criteria = %+v, acceptance = %s", got.Criteria, a.State)
		}
	}
}
