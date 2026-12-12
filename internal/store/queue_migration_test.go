package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestQueueMigrationPreservesLegacyMoves(t *testing.T) {
	path := filepath.Join(t.TempDir(), "queue.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, migration := range migrations[:35] {
		if _, err := db.Exec(migration); err != nil {
			t.Fatal(err)
		}
	}
	// A and B still follow the old newest-first default. C was moved over D.
	_, err = db.Exec(`PRAGMA user_version=35;
 INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p','P','file:///repo.git','main','{}',1000);
 INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated,queue_pos) VALUES
 ('A','p','dev','A','ready','',1,4),('B','p','dev','B','ready','',2,3),
 ('C','p','dev','C','ready','',3,1),('D','p','dev','D','ready','',4,2);`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	high := "high"
	if _, err := s.UpdateTask("A", TaskPatch{Priority: &high}); err != nil {
		t.Fatal(err)
	}
	q, err := s.Queue("p")
	if err != nil || len(q) != 4 || q[0].ID+q[1].ID+q[2].ID+q[3].ID != "CDAB" {
		t.Fatalf("after migration: %+v %v", q, err)
	}
}
