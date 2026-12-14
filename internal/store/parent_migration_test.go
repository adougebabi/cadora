package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
)

func TestCanceledParentMigration(t *testing.T) {
	for _, version := range []int{35, 46, 55, 57} {
		t.Run(fmt.Sprint(version), func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "parent.db")
			db, err := sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			for _, migration := range migrations[:version] {
				if _, err := db.Exec(migration); err != nil {
					t.Fatal(err)
				}
			}
			_, err = db.Exec(fmt.Sprintf(`PRAGMA user_version=%d;
 INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p','P','file:///repo.git','main','{}',1000);
 INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated,queue_pos,parent_id) VALUES
 ('P','p','parent','头像','triage','',1,0,''),
 ('C','p','dev','圆脸','canceled','',1,1,'P'),
 ('D','p','dev','方脸','done','',1,2,'P'),
 ('E','p','dev','外部依赖','ready','',1,3,'');
 UPDATE tasks SET deps='["C"]' WHERE id='P';`, version))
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
			for i := 0; i < 2; i++ {
				p, err := s.Task("P")
				if err != nil || p.State != "done" {
					t.Fatalf("parent: %+v %v", p, err)
				}
				if _, err := s.db.Exec(schemaV58); err != nil {
					t.Fatal(err)
				}
			}
			check := func(query, want string, args ...any) {
				t.Helper()
				if _, err := s.db.Exec(query, args...); err != nil {
					t.Fatal(err)
				}
				p, err := s.Task("P")
				if err != nil || p.State != want {
					t.Fatalf("%s %v: want %s, got %+v (%v)", query, args, want, p, err)
				}
			}
			for _, state := range []string{"developing", "verifying", "awaiting_merge", "integrating", "parked"} {
				check("UPDATE tasks SET state=? WHERE id='D'", "triage", state)
			}
			check(`UPDATE tasks SET deps='["C","E"]' WHERE id='P'`, "triage")
			check("UPDATE tasks SET state='done' WHERE id='D'", "triage")
			check("UPDATE tasks SET state='canceled' WHERE id='E'", "triage")
			check("UPDATE tasks SET state='done' WHERE id='E'", "done")
			check("UPDATE tasks SET state='ready' WHERE id='E'", "triage")
			check("UPDATE tasks SET deps='[]' WHERE id='P'", "done")
			check("UPDATE tasks SET state='developing' WHERE id='D'", "triage")
			check("UPDATE tasks SET state='canceled' WHERE id='D'", "done")
		})
	}
}
