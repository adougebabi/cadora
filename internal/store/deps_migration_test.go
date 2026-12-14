package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"slices"
	"testing"
)

// T-309 C3/C5/C6: v49 rewrites a dependency stored as the upstream's exact,
// unique title to its ID; placeholders and ambiguous titles stay as they are
// and do not stop the migration. Startup backs up and verifies first, and a
// re-run changes nothing.
func TestDepsTitleMigration(t *testing.T) {
	for _, version := range []int{38, 47} {
		t.Run(fmt.Sprint(version), func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "deps.db")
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
 INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p','P','file:///repo.git','main','{}',1000),('q','Q','file:///q.git','main','{}',1000);
 INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated,deps) VALUES
 ('T-237','p','dev','按 bot 计算保底份额与机动槽','done','',1,'[]'),
 ('T-238','p','dev','派工按份额与机动槽','ready','',1,'["按 bot 计算保底份额与机动槽"]'),
 ('T-239','p','dev','看板显示占槽','ready','',1,'["派工按份额与机动槽"]'),
 ('T-240','p','dev','额度用尽释放槽位','ready','',1,'["派工按份额与机动槽"]'),
 ('T-241','p','dev','额度恢复重新排队','ready','',1,'["额度用尽释放槽位"]'),
 ('T-243','p','dev','空间页口径一致','ready','',1,'["看板显示占槽","T-240"]'),
 ('T-250','p','dev','重名','ready','',1,'[]'),
 ('T-251','p','dev','重名','ready','',1,'[]'),
 ('T-252','p','dev','依赖重名','ready','',1,'["重名"]'),
 ('T-265','p','dev','占位依赖','ready','',1,'["T-new-1","按 bot 计算保底份额与机动槽"]'),
 ('T-266','p','dev','坏数据','ready','',1,'not json'),
 ('T-270','q','dev','别的项目','ready','',1,'["看板显示占槽"]');`, version))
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
			backups, _ := filepath.Glob(path + fmt.Sprintf(".v%d-*.bak", version))
			if len(backups) != 1 {
				t.Fatalf("backups: %v", backups)
			}
			if err := verifyBackup(backups[0], version); err != nil {
				t.Fatal(err)
			}
			want := map[string]string{
				"T-238": `["T-237"]`,
				"T-239": `["T-238"]`,
				"T-240": `["T-238"]`,
				"T-241": `["T-240"]`,
				"T-243": `["T-239","T-240"]`,
				"T-252": `["重名"]`,              // two tasks share it: not guessed
				"T-265": `["T-new-1","T-237"]`, // placeholder kept, the rest fixed
				"T-266": `not json`,            // left alone, migration still ran
				"T-270": `["看板显示占槽"]`,          // the title lives in another project
			}
			for i := 0; i < 2; i++ {
				for id, deps := range want {
					var got string
					if err := s.db.QueryRow("SELECT deps FROM tasks WHERE id=?", id).Scan(&got); err != nil || got != deps {
						t.Fatalf("run %d: %s deps = %s, want %s (%v)", i, id, got, deps, err)
					}
				}
				if _, err := s.db.Exec(schemaV49); err != nil {
					t.Fatal(err)
				}
			}
			var v int
			if err := s.db.QueryRow("PRAGMA user_version").Scan(&v); err != nil || v != len(migrations) {
				t.Fatalf("user_version = %d %v", v, err)
			}
			task, err := s.Task("T-238")
			if err != nil || !slices.Equal(task.Deps, []string{"T-237"}) {
				t.Fatalf("T-238: %+v %v", task, err)
			}
			up, err := s.Task("T-237")
			if err != nil || up.State != "done" {
				t.Fatalf("T-237: %+v %v", up, err)
			}
		})
	}
}
