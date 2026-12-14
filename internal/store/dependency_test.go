package store_test

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"cadora/internal/store"
)

func chainTask(t *testing.T, s *store.Store, pool bool, deps ...string) string {
	t.Helper()
	task, err := s.CreateTask("demo", store.NewTask{Title: "等待链检查", Bot: "demo-dev-1", Pool: pool, Size: "medium", Deps: deps})
	if err != nil {
		t.Fatal(err)
	}
	return task.ID
}

func chainMessages(t *testing.T, s *store.Store, fragment string, want int) string {
	t.Helper()
	var text string
	for _, conv := range []string{"pm:demo", "group:demo"} {
		msgs, err := s.Messages(conv)
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, m := range msgs {
			body, _ := m.Body["text"].(string)
			if m.Author == "pm" && strings.Contains(body, fragment) {
				text = body
				count++
			}
		}
		if count != want {
			t.Fatalf("%s got %d messages containing %q, want %d: %+v", conv, count, fragment, want, msgs)
		}
	}
	return text
}

// C1: both paths survive a shared root without inventing a cycle.
func TestDependencyChainBranches(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	root := chainTask(t, s, false)
	a := chainTask(t, s, false, root)
	b := chainTask(t, s, false, root)
	leaf := chainTask(t, s, false, a, b)
	task, err := s.Task(leaf)
	if err != nil {
		t.Fatal(err)
	}
	if task.QueueWait != "dependency" || task.QueueRank != 0 || !strings.Contains(task.Waiting, a+" → "+root+"、"+b+" → "+root) || strings.Contains(task.Waiting, "循环") {
		t.Fatalf("%+v", task)
	}
	chainMessages(t, s, "形成循环依赖", 0)
	if path := os.Getenv("T144_CHAIN_FIXTURE"); path != "" {
		tasks, err := s.Tasks("demo")
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(map[string]any{"tasks": tasks, "task": task})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

// C2: detect a non-leading root even with another task running, and rearm on recovery.
func TestDependencyChainPool(t *testing.T) {
	s, _, sp, bot := poolSetup(t)
	chainTask(t, s, false)
	if run, err := s.NextRun(sp); err != nil || run == nil {
		t.Fatalf("run %v: %v", run, err)
	}
	levels := []string{"small"}
	set := func(id string, l []string) {
		t.Helper()
		if _, err := s.UpdateBot(id, store.BotPatch{Levels: &l}); err != nil {
			t.Fatal(err)
		}
	}
	set("demo-dev-1", levels)
	root := chainTask(t, s, true)
	pinned := chainTask(t, s, false)
	middle := chainTask(t, s, false, pinned, root)
	chainMessages(t, s, "没有接这个难度", 0)
	set(bot, levels)
	msg := chainMessages(t, s, "没有接这个难度", 1)
	first, _ := s.Bot("demo-dev-1")
	if !strings.Contains(msg, root) || !strings.Contains(msg, "PM 决定") || !strings.Contains(msg, first.Name) {
		t.Fatal(msg)
	}
	chainTask(t, s, false, middle, root)
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "没有接这个难度", 1)
	set(bot, []string{})
	chainMessages(t, s, "不再因接单难度", 1)
	set(bot, levels)
	chainMessages(t, s, "没有接这个难度", 2)
	if _, err := s.ReassignTask(root, bot); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "不再因接单难度", 2)
}

// C3: the incoming tail is not a member, and a self-loop is a cycle.
func TestDependencyChainCycle(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	// Creating a task only accepts existing prerequisites, so close the cycle
	// afterwards the way legacy rows (or a later edit) would have it.
	tail := chainTask(t, s, false)
	a := chainTask(t, s, false)
	b := chainTask(t, s, false, a)
	if err := store.ExecForTest(s, `UPDATE tasks SET deps=json_array(?) WHERE id=?`, a, tail); err != nil {
		t.Fatal(err)
	}
	if err := store.ExecForTest(s, `UPDATE tasks SET deps=json_array(?) WHERE id=?`, b, a); err != nil {
		t.Fatal(err)
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	msg := chainMessages(t, s, "形成循环依赖", 1)
	if strings.Contains(msg, tail) || !strings.Contains(msg, a+"、"+b) {
		t.Fatal(msg)
	}
	if got := waiting(t, s, tail); !strings.Contains(got, a+" → "+b+" → "+a+"（循环）") {
		t.Fatal(got)
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "形成循环依赖", 1)
	self := chainTask(t, s, false)
	if err := store.ExecForTest(s, `UPDATE tasks SET deps=json_array(?) WHERE id=?`, self, self); err != nil {
		t.Fatal(err)
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "形成循环依赖", 2)
	if _, err := s.TaskAction(a, "pause"); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "循环等待已解除", 1)
	if _, err := s.TaskAction(a, "resume"); err != nil {
		t.Fatal(err)
	}
	chainMessages(t, s, "形成循环依赖", 3)
}
