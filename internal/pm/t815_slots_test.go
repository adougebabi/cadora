package pm

import (
	"path/filepath"
	"sync"
	"testing"
	"time"

	"cadora/internal/provider"
	"cadora/internal/store"
)

func TestPMTurnTakesNoSlot(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pm.db")
	s, sp := opsSetupAt(t, path)
	db := draftDatabase(t, path)
	task, err := s.CreateTask("demo", store.NewTask{Title: "existing work", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if run, err := s.NextRun(sp); err != nil || run == nil || run.TaskID != task.ID {
		t.Fatalf("start worker run: %+v %v", run, err)
	}
	assertCounts := func(stage string) {
		t.Helper()
		var runs int
		if err := db.QueryRow("SELECT COUNT(*) FROM runs").Scan(&runs); err != nil || runs != 1 {
			t.Fatalf("%s: %d run records, want the existing worker run only (%v)", stage, runs, err)
		}
		spaces, err := s.Spaces()
		if err != nil || len(spaces) != 1 || spaces[0].SlotsUsed != 1 {
			t.Fatalf("%s: worker occupancy changed: %+v %v", stage, spaces, err)
		}
	}
	assertCounts("before turn")
	p := &stepModel{hold: make(chan struct{}), started: make(chan struct{}), next: func(_ int, _ provider.Request) provider.Response {
		return provider.Response{Message: provider.Message{Content: "已有一项工作在进行。"}}
	}}
	release := sync.OnceFunc(func() { close(p.hold) })
	a := New(s, p)
	defer func() {
		release()
		a.Wait()
	}()
	m, err := s.PostUserMessage("pm:demo", "现在进展如何？", "")
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(m)
	select {
	case <-p.started:
	case <-time.After(5 * time.Second):
		t.Fatal("PM did not call the conversation model while the worker slot was full")
	}
	assertCounts("while model is responding")
	release()
	a.Wait()
	assertCounts("after turn")
	texts := pmTexts(t, s)
	if len(texts) == 0 || texts[len(texts)-1].Body["text"] != "已有一项工作在进行。" {
		t.Fatalf("PM reply: %v", texts)
	}
}
