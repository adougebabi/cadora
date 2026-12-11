package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// C4: a v17 database gets the labels column on open, and its old tasks read back with an empty array.
func TestLabelsMigrationV17ToV18(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v17.db")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 17; i++ {
		if _, err := db.Exec(migrations[i]); err != nil {
			db.Close()
			t.Fatalf("apply schema v%d: %v", i+1, err)
		}
	}
	for _, q := range []string{
		"PRAGMA user_version = 17",
		`INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p1','P1','file:///repo.git','main','{}',1000)`,
		`INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated,queue_pos) VALUES('T-1','p1','dev','旧任务','ready','',1000,1)`,
	} {
		if _, err := db.Exec(q); err != nil {
			db.Close()
			t.Fatal(err)
		}
	}
	db.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open v17 db: %v", err)
	}
	defer s.Close()
	var uv int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&uv); err != nil || uv != len(migrations) {
		t.Fatalf("user_version = %d, want %d (err=%v)", uv, len(migrations), err)
	}
	task, err := s.Task("T-1")
	if err != nil || task.Labels == nil || len(task.Labels) != 0 {
		t.Fatalf("old task = %+v err=%v", task, err)
	}
	tasks, err := s.Tasks("p1")
	if err != nil || len(tasks) != 1 || tasks[0].Labels == nil {
		t.Fatalf("old task list = %+v err=%v", tasks, err)
	}
	q, err := s.Queue("p1")
	if err != nil || len(q) != 1 || q[0].Labels == nil {
		t.Fatalf("old queue = %+v err=%v", q, err)
	}
	// A broken value does not break reading either.
	s.db.Exec("UPDATE tasks SET labels='not json' WHERE id='T-1'")
	if task, err := s.Task("T-1"); err != nil || task.Labels == nil || len(task.Labels) != 0 {
		t.Fatalf("bad labels = %+v err=%v", task, err)
	}
	if _, err := s.Labels("p1"); err != nil {
		t.Fatalf("label choices with a bad value: %v", err)
	}
}
