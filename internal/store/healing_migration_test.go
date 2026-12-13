package store

import (
	"database/sql"
	"testing"
)

func TestHealingMigrationFromV37(t *testing.T) {
	for _, variant := range []string{"dev", "task"} {
		t.Run(variant, func(t *testing.T) {
			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			for _, migration := range migrations[:37] {
				if _, err := db.Exec(migration); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := db.Exec(`PRAGMA user_version=37;
				INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p','P','file:///repo.git','dev','{}',1);
				INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated) VALUES('T-1','p','dev','A','done','',1);
				INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started) VALUES('R-1','T-1','dev','','','Codex','succeeded',1)`); err != nil {
				t.Fatal(err)
			}
			want := ""
			if variant == "task" {
				want = "已有自愈记录"
				if _, err := db.Exec(schemaV38); err != nil {
					t.Fatal(err)
				}
				if _, err := db.Exec("UPDATE runs SET pm_log=?", want); err != nil {
					t.Fatal(err)
				}
			}
			s := &Store{db: db}
			if err := s.migrate(); err != nil {
				t.Fatal(err)
			}
			var got string
			if err := s.db.QueryRow("SELECT pm_log FROM runs WHERE id='R-1'").Scan(&got); err != nil || got != want {
				t.Fatalf("pm_log = %q, want %q, err = %v", got, want, err)
			}
		})
	}
}
