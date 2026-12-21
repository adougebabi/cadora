package store

import (
	"fmt"
	"testing"
	"time"
)

// heldPrototype puts version v of a design task's prototype in front of PM (held, as recordPrototype does
// with the gate on) and returns its id.
func heldPrototype(t *testing.T, s *Store, taskID string, v int) string {
	t.Helper()
	id := fmt.Sprintf("P-%s-%d", taskID, v)
	if _, err := s.db.Exec(`INSERT INTO prototypes(id,task_id,version,note,screenshots,state,created,pm_gate) VALUES(?,?,?,?,'[]','draft',?,?)`,
		id, taskID, v, fmt.Sprintf("第 %d 版", v), s.now(), gatePending); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE tasks SET kind='design', state='awaiting_approval', prototype_id=? WHERE id=?", id, taskID); err != nil {
		t.Fatal(err)
	}
	return id
}

func prototypeCards(t *testing.T, s *Store, conv, protoID string) int {
	t.Helper()
	msgs, err := s.Messages(conv)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, m := range msgs {
		if m.Kind == "prototype" && m.Body["prototypeId"] == protoID {
			n++
		}
	}
	return n
}

func inboxHas(t *testing.T, s *Store, id string) bool {
	t.Helper()
	items, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range items {
		if it.ID == id {
			return true
		}
	}
	return false
}

// A prototype PM sends back never reaches him (no card, no inbox item), up to PMGateRounds versions in a
// row; the next one goes to him whatever PM thinks, and one PM passes goes to him at once.
func TestPMGatesPrototypes(t *testing.T) {
	s, _, _, _ := patrolSetup(t, true, 0)
	s.PMGatesPrototypes = true
	task, err := s.CreateTask("demo", NewTask{Title: "设计：收藏页", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	back := []RejectNote{{Category: RejectVisual, Text: "和参考图的卡片间距对不上"}}
	for v := 1; v <= PMGateRounds; v++ {
		p := heldPrototype(t, s, task.ID, v)
		if inboxHas(t, s, "prototype:"+task.ID) {
			t.Fatalf("v%d held for PM but in his inbox", v)
		}
		r, err := s.ReviewPrototype(task.ID, "back", "建议打回：间距不对", back)
		if err != nil {
			t.Fatal(err)
		}
		if !r.SentBack {
			t.Fatalf("v%d: PM's back verdict did not send it back", v)
		}
		got, _ := s.Task(task.ID)
		if got.State != "ready" || s.PrototypeGate(p) != gateAutoBack {
			t.Fatalf("v%d after PM sent it back: state %s gate %q", v, got.State, s.PrototypeGate(p))
		}
		if n := prototypeCards(t, s, "pm:demo", p); n != 0 {
			t.Fatalf("v%d reached his chat: %d cards", v, n)
		}
	}
	// Rounds used up: PM still says back, but he sees this one.
	p := heldPrototype(t, s, task.ID, PMGateRounds+1)
	r, err := s.ReviewPrototype(task.ID, "back", "建议打回：还是不对", back)
	if err != nil {
		t.Fatal(err)
	}
	if r.SentBack || s.PrototypeGate(p) != gateShown || prototypeCards(t, s, "pm:demo", p) != 1 || !inboxHas(t, s, "prototype:"+task.ID) {
		t.Fatalf("after %d rounds it should go to him: sentBack=%v gate=%q", PMGateRounds, r.SentBack, s.PrototypeGate(p))
	}

	// A new task: PM passes the first version, he gets it straight away.
	other, _ := s.CreateTask("demo", NewTask{Title: "设计：设置页", Bot: "demo-dev-1"})
	p2 := heldPrototype(t, s, other.ID, 1)
	if _, err := s.ReviewPrototype(other.ID, "pass", "建议通过：和参考图一致", nil); err != nil {
		t.Fatal(err)
	}
	if s.PrototypeGate(p2) != gateShown || prototypeCards(t, s, "group:demo", p2) != 1 || prototypeCards(t, s, "pm:demo", p2) != 1 {
		t.Fatalf("passed prototype not shown: gate %q", s.PrototypeGate(p2))
	}
	// Releasing again changes nothing.
	s.ReleasePrototype(other.ID)
	if prototypeCards(t, s, "pm:demo", p2) != 1 {
		t.Fatal("released twice")
	}
}

// PM never decides (down, or gave no verdict): the prototype goes to him after PMGateStale.
func TestHeldPrototypeGoesOutWhenPMIsSilent(t *testing.T) {
	s, c, _, _ := patrolSetup(t, true, 0)
	s.PMGatesPrototypes = true
	task, _ := s.CreateTask("demo", NewTask{Title: "设计：收藏页", Bot: "demo-dev-1"})
	p := heldPrototype(t, s, task.ID, 1)
	s.ReleaseStalePrototypes()
	if s.PrototypeGate(p) != gatePending {
		t.Fatal("released before PM had time")
	}
	*c = c.Add(PMGateStale + time.Minute)
	if err := s.ReleaseStalePrototypes(); err != nil {
		t.Fatal(err)
	}
	if s.PrototypeGate(p) != gateShown || prototypeCards(t, s, "pm:demo", p) != 1 {
		t.Fatalf("stale prototype not shown: %q", s.PrototypeGate(p))
	}
}

// A held prototype of a design task with no message of his: reading the pending reports must not query
// inside its row loop (one connection), and still reports the prototype to PM.
func TestPendingReportsWithHeldPrototypeDoesNotHang(t *testing.T) {
	s, _, _, _ := patrolSetup(t, true, 0)
	s.PMGatesPrototypes = true
	task, _ := s.CreateTask("demo", NewTask{Title: "设计：收藏页", Bot: "demo-dev-1"})
	heldPrototype(t, s, task.ID, 1)
	done := make(chan []Report, 1)
	go func() { reps, _ := s.PendingReports(); done <- reps }()
	select {
	case reps := <-done:
		found := false
		for _, r := range reps {
			found = found || r.TaskID == task.ID
		}
		if !found {
			t.Fatalf("held prototype not reported: %+v", reps)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("PendingReports hung on a held prototype")
	}
}
