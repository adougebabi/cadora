package store

import (
	"path/filepath"
	"strings"
	"testing"
)

// The v43 repair, its SQL and the version bump commit together or not at all.
func TestV43RollsBackAsOne(t *testing.T) {
	s, _ := schedSetup(t)
	s.testExec(t, `DROP TABLE task_waits;
		ALTER TABLE projects DROP COLUMN hotfix_until;
		UPDATE projects SET hotfix_space='keep';
		CREATE INDEX task_waits ON projects(hotfix_space);
		PRAGMA user_version=42`)
	before := schemaSnapshot(t, s)
	if err := s.migrate(); err == nil || !strings.Contains(err.Error(), "migrate schema to v43") {
		t.Fatalf("wanted v43 failure, got %v", err)
	}
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 42 || schemaSnapshot(t, s) != before {
		t.Fatalf("not rolled back: version=%d err=%v", version, err)
	}
	s.testExec(t, "DROP INDEX task_waits")
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var space string
	if err := s.db.QueryRow("SELECT hotfix_space FROM projects WHERE hotfix_until=0 AND NOT EXISTS(SELECT 1 FROM task_waits)").Scan(&space); err != nil || space != "keep" {
		t.Fatalf("repair: space=%q err=%v", space, err)
	}
}

// An upgrade starts from a verified copy next to the database; fresh and
// current databases are not copied.
func TestMigrateBacksUpFirst(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "control.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "DROP TABLE task_waits; PRAGMA user_version=42")
	s.Close()
	if s, err = Open(path); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if s, err = Open(path); err != nil {
		t.Fatal(err)
	}
	s.Close()
	backups, _ := filepath.Glob(path + ".v*.bak")
	if len(backups) != 1 || !strings.HasPrefix(filepath.Base(backups[0]), "control.db.v42-") {
		t.Fatalf("backups=%v", backups)
	}
	if err := verifyBackup(backups[0], 42); err != nil {
		t.Fatal(err)
	}
	if err := verifyBackup(backups[0], 43); err == nil {
		t.Fatal("verified a copy at the wrong version")
	}
}

func schemaSnapshot(t *testing.T, s *Store) string {
	t.Helper()
	var snapshot string
	if err := s.db.QueryRow(`SELECT group_concat(sql, char(10) ORDER BY name) FROM sqlite_schema`).Scan(&snapshot); err != nil {
		t.Fatal(err)
	}
	return snapshot
}
