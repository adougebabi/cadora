package store

import (
	"strings"
	"testing"
)

func schemaSnapshot(t *testing.T, s *Store) string {
	t.Helper()
	var snapshot string
	if err := s.db.QueryRow(`SELECT group_concat(sql, char(10) ORDER BY name) FROM sqlite_schema`).Scan(&snapshot); err != nil {
		t.Fatal(err)
	}
	return snapshot
}

func TestV37PreservesExistingData(t *testing.T) {
	s, _ := schedSetup(t, "medium")
	s.testExec(t, `PRAGMA user_version=36;
		UPDATE projects SET hotfix_main='sha',hotfix_space='sp',hotfix_until=123,hotfix_decision='d';
		INSERT INTO task_waits SELECT 'T-1','quota',id,7 FROM messages LIMIT 1`)
	before := schemaSnapshot(t, s)
	for range 2 {
		if err := s.migrate(); err != nil {
			t.Fatal(err)
		}
		if schemaSnapshot(t, s) != before {
			t.Fatal("changed complete schema")
		}
		var checks int
		if err := s.db.QueryRow(`SELECT checks FROM task_waits, projects WHERE task_id='T-1' AND cause='quota'
			AND hotfix_main='sha' AND hotfix_space='sp' AND hotfix_until=123 AND hotfix_decision='d'`).Scan(&checks); err != nil || checks != 7 {
			t.Fatalf("checks=%d err=%v", checks, err)
		}
	}
}

func TestV37Rollback(t *testing.T) {
	s, _ := schedSetup(t)
	s.testExec(t, `PRAGMA user_version=36;
		DROP TABLE task_waits;
		ALTER TABLE projects DROP COLUMN hotfix_until;
		UPDATE projects SET hotfix_space='keep';
		INSERT INTO messages(id,conversation_id,author,kind,at,body)
		VALUES('missing','group:demo','pm','dispatch',1,'{"note":"发起调查"}');
		CREATE TRIGGER fail_repair BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT,'forced failure'); END`)
	before := schemaSnapshot(t, s)
	if err := s.migrate(); err == nil || !strings.Contains(err.Error(), "forced failure") {
		t.Fatalf("wanted failure after schema repair, got %v", err)
	}
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 36 || schemaSnapshot(t, s) != before {
		t.Fatalf("rollback failed: version=%d err=%v", version, err)
	}
	// Simulate an instance that already ran T-172's message-only migration.
	s.testExec(t, "PRAGMA user_version=37")
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var space string
	if err := s.db.QueryRow("SELECT hotfix_space FROM projects WHERE hotfix_until=0 AND NOT EXISTS(SELECT 1 FROM task_waits)").Scan(&space); err != nil || space != "keep" {
		t.Fatalf("partial repair: space=%q err=%v", space, err)
	}
}
