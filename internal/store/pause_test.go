package store_test

import (
	"encoding/json"
	"testing"
	"time"

	"cadora/internal/store"
)

// Pausing stops a task's work and takes it out of the person's pile; resuming picks it up where it was.
func TestPauseAndResume(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":1}`))
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	ver := devToVerify(t, s, sp, a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}) // A awaits merge: the cap is full
	b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1"})
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("cap full, but %s started", run.TaskID)
	}

	// Pausing A (awaiting merge) frees the cap; B starts.
	if got, err := s.TaskAction(a.ID, "pause"); err != nil || got.State != "paused" {
		t.Fatalf("pause A: %v %+v", err, got)
	}
	run, _ := s.NextRun(sp)
	if run == nil || run.TaskID != b.ID {
		t.Fatalf("B should start: %+v", run)
	}

	// Pausing B while it runs: the space is told to stop, and its late result does not move B.
	if _, err := s.TaskAction(b.ID, "pause"); err != nil {
		t.Fatal(err)
	}
	if cancel, _ := s.RunEvents(sp, run.RunID, nil); !cancel {
		t.Fatal("the space is not told to stop")
	}
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "已取消"})
	if got, _ := s.Task(b.ID); got.State != "paused" {
		t.Fatalf("a late result moved the paused task: %s", got.State)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("a paused task got a run: %+v", run)
	}
	if _, err := s.TaskAction(b.ID, "pause"); err == nil {
		t.Fatal("paused twice")
	}

	// Resume: B goes back to the queue, A back to waiting for the merge.
	if got, err := s.TaskAction(b.ID, "resume"); err != nil || got.State != "ready" {
		t.Fatalf("resume B: %v %+v", err, got)
	}
	if got, err := s.TaskAction(a.ID, "resume"); err != nil || got.State != "awaiting_merge" {
		t.Fatalf("resume A: %v %+v", err, got)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("A waits on the person again, so the cap holds B: %+v", run)
	}
	if _, err := s.TaskAction(b.ID, "resume"); err == nil {
		t.Fatal("resumed a task that is not paused")
	}
}

func TestStoppedRunDoesNotHoldSlotOrRestart(t *testing.T) {
	for _, tc := range []struct{ action, want string }{
		{"pause", "paused"},
		{"skip", "awaiting_merge"},
	} {
		t.Run(tc.action, func(t *testing.T) {
			s, c, sp, _ := spaceSetup(t)
			s.AssignSpace("demo", sp)
			a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
			ver := devToVerify(t, s, sp, a.ID)
			if _, err := s.TaskAction(a.ID, tc.action); err != nil {
				t.Fatal(err)
			}
			b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1"})
			if next, err := s.NextRun(sp); err != nil || next == nil || next.TaskID != b.ID {
				t.Errorf("stopping A must release the slot for B: %+v %v", next, err)
			}
			c.add(store.RunLostAfter + time.Second)
			if err := s.Sweep(); err != nil {
				t.Fatal(err)
			}
			// A late result and the timeout sweep are both allowed after a stop.
			if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
				t.Fatal(err)
			}
			if got, _ := s.Task(a.ID); got.State != tc.want {
				t.Fatalf("expected %s after stopping, got %s", tc.want, got.State)
			}
			if next, _ := s.NextRun(sp); next != nil && next.TaskID == a.ID {
				t.Fatalf("stopped task was started again: %+v", next)
			}
		})
	}
}
