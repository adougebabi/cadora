package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenSchema(t *testing.T) {
	for _, tc := range []struct {
		name, change string
		want         []string
	}{
		{"complete", "ALTER TABLE projects ADD COLUMN extra TEXT", nil},
		// v43 restores task_waits and hotfix_*; queue_manual was in the shipped v36.
		{"v36 drift", `DROP TABLE step_skips;
			DROP TRIGGER dependency_project; DROP TRIGGER dependency_queue; DROP TRIGGER dependency_run;
			DROP TRIGGER dependency_task; DROP TRIGGER dependency_bot_added; DROP TRIGGER dependency_bot;
			DROP TABLE dependency_watch; DROP INDEX active_pm_report; ALTER TABLE decisions DROP COLUMN report_key;
			DROP TABLE task_waits;
			ALTER TABLE projects DROP COLUMN hotfix_until;
			ALTER TABLE tasks DROP COLUMN queue_manual;
			PRAGMA user_version=36`, []string{"mismatch at v36", "tasks.queue_manual", "schema_v36.sql"}},
		{"repaired leftovers still required", `DROP TABLE task_waits;
			ALTER TABLE projects DROP COLUMN hotfix_main`, []string{
			fmt.Sprintf("mismatch at v%d", len(migrations)), "table task_waits", "projects.hotfix_main", "schema_v36.sql",
		}},
		{"current version drift", `ALTER TABLE task_waits DROP COLUMN checks;
			ALTER TABLE tasks DROP COLUMN changed_files;
			ALTER TABLE runs DROP COLUMN attempt`, []string{
			"task_waits.checks", "schema_v36.sql", "tasks.changed_files", "schema_v27.sql", "runs.attempt", "schema_v2.sql",
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "control.db")
			s, err := Open(path)
			if err != nil {
				t.Fatal(err)
			}
			_, err = s.db.Exec(tc.change)
			s.Close()
			if err != nil {
				t.Fatal(err)
			}
			s, err = Open(path)
			if err == nil {
				s.Close()
				if tc.want != nil {
					t.Fatal("opened incomplete database")
				}
				return
			}
			if tc.want == nil {
				t.Fatal(err)
			}
			for _, part := range tc.want {
				if !strings.Contains(err.Error(), part) {
					t.Errorf("missing %q in %v", part, err)
				}
			}
			if tc.name == "v36 drift" && (strings.Contains(err.Error(), "task_waits") || strings.Contains(err.Error(), "hotfix")) {
				t.Errorf("reported objects v43 restores: %v", err)
			}
		})
	}
}

func TestSchemaProbeFailure(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	assertProbeFailure := func(err error) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), "schema probe failed") || strings.Contains(err.Error(), "missing") {
			t.Fatalf("expected probe failure, got %v", err)
		}
	}
	assertProbeFailure(checkSchema(db, len(migrations), nil))
	_, err = Open(t.TempDir()) // A directory cannot be opened as a database.
	assertProbeFailure(err)
}
