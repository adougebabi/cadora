package store

import (
	"slices"
	"strconv"
	"testing"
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
