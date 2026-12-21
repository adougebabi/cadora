package store

import (
	"strconv"
	"strings"
	"testing"
)

// acceptanceMigration is the migration that adds tasks.acceptance (T-328), found by content: its number is
// taken at merge time (rule db-migration-idempotent-next-number).
func acceptanceMigration(t *testing.T) (version int, sql string) {
	t.Helper()
	for i, m := range migrations {
		if strings.Contains(m, "ADD COLUMN acceptance ") {
			return i + 1, m
		}
	}
	t.Fatal("no migration adds tasks.acceptance")
	return 0, ""
}

// It upgrades a database at the previous version keeping its tasks, replays on one that already has the
// column without error, and a database claiming the version but missing the column is reported by name.
func TestAcceptanceMigration(t *testing.T) {
	version, _ := acceptanceMigration(t)
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec(`INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p','P','r','main','{}',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO tasks(id,project_id,kind,title,state,summary,updated) VALUES('T-1','p','dev','x','done','3 项检查全部通过',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("ALTER TABLE tasks DROP COLUMN acceptance"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1)); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	// Replayed from the version before on a database that already has the column: skipped, no error.
	s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1))
	if err := s.migrate(); err != nil {
		t.Fatalf("replay: %v", err)
	}
	var v int
	var acc, summary string
	s.db.QueryRow("PRAGMA user_version").Scan(&v)
	if err := s.db.QueryRow("SELECT acceptance, summary FROM tasks WHERE id='T-1'").Scan(&acc, &summary); err != nil || acc != "" || summary == "" {
		t.Fatalf("kept: %q %q %v", acc, summary, err)
	}
	if v != len(migrations) {
		t.Fatalf("version %d", v)
	}
	// An old task has no structured result: readers get the summary only.
	if a, err := s.AcceptanceResult("T-1"); err != nil || a.State != "" || a.Summary != summary {
		t.Fatalf("fallback: %v %+v", err, a)
	}
	s.db.Exec("ALTER TABLE tasks DROP COLUMN acceptance")
	err = checkSchema(s.db, version, nil)
	if err == nil || !strings.Contains(err.Error(), "acceptance") || !strings.Contains(err.Error(), "schema_v"+strconv.Itoa(version)+".sql") {
		t.Fatalf("check: %v", err)
	}
}
