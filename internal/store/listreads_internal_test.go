package store

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// The board list ranks queue places in Go; they must match the SQL column single-task reads use.
func TestTasksQueuePlacesMatchSQL(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("cadora", "Cadora", "https://example.com/r.git", "main"); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	tx, _ := s.db.Begin()
	for i := 0; i < 120; i++ {
		kind := []string{"dev", "dev", "design", "parent"}[i%4]
		state := []string{"done", "ready", "canceled", "parked", "running", "ready", "awaiting_merge"}[i%7]
		// Repeated queue_pos values: ties fall back to the id.
		if _, err := tx.Exec("INSERT INTO tasks(id,project_id,kind,title,state,updated,queue_pos) VALUES(?,?,?,?,?,?,?)",
			fmt.Sprintf("X-%d", i), "cadora", kind, fmt.Sprintf("t%d", i), state, now-int64(i), (i*37)%23); err != nil {
			t.Fatal(err)
		}
	}
	tx.Commit()
	tasks, err := s.Tasks("cadora")
	if err != nil {
		t.Fatal(err)
	}
	if len(tasks) < 120 {
		t.Fatalf("tasks = %d", len(tasks))
	}
	ranked := 0
	for _, tk := range tasks {
		var want int
		if err := s.db.QueryRow("SELECT "+queuePosCol+" FROM tasks WHERE id=?", tk.ID).Scan(&want); err != nil {
			t.Fatal(err)
		}
		if want != tk.QueuePos {
			t.Fatalf("%s (%s, %s) queue place %d, SQL says %d", tk.ID, tk.Kind, tk.State, tk.QueuePos, want)
		}
		if one, _ := s.Task(tk.ID); one.QueuePos != want {
			t.Fatalf("%s single read %d, want %d", tk.ID, one.QueuePos, want)
		}
		if want > 0 {
			ranked++
		}
	}
	if ranked == 0 {
		t.Fatal("no task is queued")
	}
}

// The list reads use the T-92 indexes rather than scanning.
func TestListReadsUseIndexes(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for q, index := range map[string]string{
		"SELECT id FROM tasks WHERE project_id='p' ORDER BY updated DESC":                      "tasks_project_updated",
		"SELECT id FROM tasks WHERE state IN ('awaiting_approval','awaiting_merge')":           "tasks_state",
		"SELECT " + queuePosCol + " FROM tasks WHERE id='X'":                                   "tasks_open_queue",
		"SELECT COUNT(*) FROM runs WHERE space_id='s' AND state='running'":                     "runs_space_state",
		"SELECT id FROM bots WHERE 1=1 AND project_id='p' ORDER BY project_id, position, id":   "bots_project_position",
		"SELECT COUNT(*) FROM messages WHERE conversation_id='c' AND author<>'user' AND seq>5": "messages_conversation_seq",
	} {
		rows, err := s.db.Query("EXPLAIN QUERY PLAN " + q)
		if err != nil {
			t.Fatal(err)
		}
		var plan []string
		for rows.Next() {
			var a, b, c int
			var d string
			rows.Scan(&a, &b, &c, &d)
			plan = append(plan, d)
		}
		rows.Close()
		if !strings.Contains(strings.Join(plan, "; "), index) {
			t.Errorf("%s: plan %q does not use %s", q, plan, index)
		}
	}
}
