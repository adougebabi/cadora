package store

import (
	"database/sql"
	"strings"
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
				// A pre-release task database may already contain the old column.
				if _, err := db.Exec("ALTER TABLE runs ADD COLUMN pm_log TEXT NOT NULL DEFAULT ''"); err != nil {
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
			s.DataDir = t.TempDir()
			tx, err := db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			if err := recordPM(tx, 2, "R-1", "自愈完成", "处理依据"); err != nil {
				t.Fatal(err)
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
			lines, err := s.RunLog("R-1", 10)
			if err != nil || !strings.Contains(strings.Join(lines, "\n"), "自愈完成") {
				t.Fatal(err, lines)
			}
			if variant == "task" {
				var got string
				if err := s.db.QueryRow("SELECT pm_log FROM runs WHERE id='R-1'").Scan(&got); err != nil || got != want {
					t.Fatalf("pm_log = %q, want %q, err = %v", got, want, err)
				}
			}
		})
	}
}

func TestHealingRecordSurvivesWorkerResult(t *testing.T) {
	s, sp := schedSetup(t, "small")
	s.testExec(t, "DELETE FROM runs WHERE task_id='T-1'")
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(err, run)
	}
	if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "succeeded", Summary: "开发完成", Commits: 1}); err != nil {
		t.Fatal(err)
	}
	result, err := s.RunResultOf(run.RunID)
	if err != nil || result.Summary != "开发完成" || result.Commits != 1 {
		t.Fatal(err, result)
	}
	lines, err := s.RunLog(run.RunID, 30)
	if err != nil || strings.Count(strings.Join(lines, "\n"), "补排了运行") != 1 {
		t.Fatal(err, lines)
	}
}
