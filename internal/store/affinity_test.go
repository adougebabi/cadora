package store

import (
	"slices"
	"strconv"
	"testing"

	"cadora/internal/flow"
)

func TestModuleDispatch(t *testing.T) {
	s, sp := schedSetup(t)
	s.testExec(t, "UPDATE spaces SET slots=4")
	other, err := s.AddBot("demo", "dev", "second", "script")
	if err != nil {
		t.Fatal(err)
	}
	makeTask := func(title, module string, deps ...string) NewTask {
		bot := "demo-dev-1"
		if title == "list" {
			bot = other.ID
		}
		return NewTask{Title: title, Module: module, Deps: deps, Bot: bot, Pool: true}
	}
	tasks, err := s.CreateTasks("demo", "checkout", []NewTask{
		makeTask("list", " Cart "), makeTask("edit", "cart"), makeTask("pay", "billing"), makeTask("confirm", "notifications", "edit"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if tasks[0].Module != "Cart" || !slices.Equal(tasks[3].Deps, []string{tasks[1].ID}) {
		t.Fatal(tasks)
	}
	first := claimSlot(t, s, sp)
	second := claimSlot(t, s, sp)
	if first.TaskID != tasks[0].ID || second.TaskID != tasks[2].ID || first.Engine.Key == second.Engine.Key {
		t.Fatal(first, second)
	}
	if run, err := s.NextRun(sp); err != nil || run != nil {
		t.Fatal(run, err)
	}
	if d, err := s.Task(tasks[3].ID); err != nil || d.QueueWait != "dependency" || d.QueueRank != 0 {
		t.Fatal(d, err)
	}
	// With both bots idle the original placeholder would win without affinity.
	s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", second.RunID)
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", second.TaskID)
	for _, i := range []int{1, 3} {
		s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", first.RunID)
		s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", first.TaskID)
		next := claimSlot(t, s, sp)
		if next.TaskID != tasks[i].ID || next.Engine.Key != first.Engine.Key {
			t.Fatal(next)
		}
		first = next
	}
	if d, err := s.Task(first.TaskID); err != nil || d.Module != "notifications" || !slices.Equal(d.Deps, []string{tasks[1].ID}) {
		t.Fatal(d, err)
	}
}

func TestStartedParentFirst(t *testing.T) {
	s, sp := schedSetup(t)
	s.testExec(t, "UPDATE spaces SET slots=2")
	other, err := s.AddBot("demo", "dev", "second", "script")
	if err != nil {
		t.Fatal(err)
	}
	task := func(title, priority string) NewTask {
		bot := "demo-dev-1"
		if priority == "high" {
			bot = other.ID
		}
		return NewTask{Title: title, Priority: priority, Bot: bot}
	}
	a, err := s.CreateTasks("demo", "A", []NewTask{task("one", "low"), task("two", "low"), task("three", "low")})
	if err != nil {
		t.Fatal(err)
	}
	first := claimSlot(t, s, sp)
	if err := s.SetDeps(a[2].ID, []string{a[1].ID}); err != nil {
		t.Fatal(err)
	}
	b, err := s.CreateTasks("demo", "B", []NewTask{task("four", "high"), task("five", "high")})
	if err != nil {
		t.Fatal(err)
	}
	if d, err := s.Task(a[1].ID); err != nil || d.QueueRank != 1 {
		t.Fatal(d, err)
	}
	for _, want := range []string{a[1].ID, b[0].ID} {
		if want == b[0].ID {
			s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", first.RunID)
			s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", first.TaskID)
		}
		if got := claimSlot(t, s, sp); got.TaskID != want {
			t.Fatalf("got %s want %s", got.TaskID, want)
		}
	}
}

func TestModuleMigrationReplay(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	version := slices.Index(migrations, schemaV51)
	s.testExec(t, "ALTER TABLE tasks DROP COLUMN module")
	for range 2 {
		s.testExec(t, "PRAGMA user_version="+strconv.Itoa(version))
		if err := s.migrate(); err != nil {
			t.Fatal(err)
		}
		if d, err := s.Task("T-1"); err != nil || d.Module != "" {
			t.Fatal(d, err)
		}
	}
}

// Two tasks that both build on a merged task are not one assignment, and a task in verification holds
// nobody: only an unfinished, related task that is developing makes another wait.
func TestGroupWaitSkipsFinishedLinksAndVerification(t *testing.T) {
	s, _ := schedSetup(t)
	tasks, err := s.CreateTasks("demo", "batch", []NewTask{
		{Title: "base", Module: "store", Bot: "demo-dev-1"},
		{Title: "left", Module: "inbox", Deps: []string{"base"}, Bot: "demo-dev-1"},
		{Title: "right", Module: "board", Deps: []string{"base"}, Bot: "demo-dev-1"},
		{Title: "next", Module: "inbox", Bot: "demo-dev-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	base, left, right, next := tasks[0].ID, tasks[1].ID, tasks[2].ID, tasks[3].ID
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", base)
	s.testExec(t, "INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES('r-busy',?,'dev','demo-dev-1','','claude','running',1,1,1,'')", left)
	waits := func() map[string]string {
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		sit := &flow.Situation{}
		if err := developmentGroups(tx, "demo", sit); err != nil {
			t.Fatal(err)
		}
		return sit.GroupWait
	}
	w := waits()
	if w[right] != "" {
		t.Fatalf("%s must not wait for %s through finished %s: %v", right, left, base, w)
	}
	if w[next] != left {
		t.Fatalf("same module in the same batch still waits: %v", w)
	}
	s.testExec(t, "UPDATE runs SET kind='verify' WHERE id='r-busy'")
	if w := waits(); len(w) != 0 {
		t.Fatalf("a task in verification holds nobody: %v", w)
	}
}
