package store

import (
	"strconv"
	"strings"
	"testing"
)

// T-306: the migration that records whether a manual release lifted a local pause. Found by content, not
// by number: the number is taken at merge time (rule db-migration-idempotent-next-number).
func TestQuotaResetLocalPauseMigrationIdempotent(t *testing.T) {
	version := 0
	for i, m := range migrations {
		if strings.Contains(m, "ADD COLUMN local_pause") {
			version = i + 1
		}
	}
	if version == 0 {
		t.Fatal("no migration adds quota_resets.local_pause")
	}
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec("INSERT INTO quota_resets(space_id,engine,actor,at,local_pause) VALUES('s','Codex','me',1,1)"); err != nil {
		t.Fatal(err)
	}
	// Replayed on a database that already has the column (version rolled back): skipped, data kept.
	if _, err := s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1)); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var kept int
	if err := s.db.QueryRow("SELECT local_pause FROM quota_resets").Scan(&kept); err != nil || kept != 1 {
		t.Fatal(kept, err)
	}
	// A database one version behind gets the column, old rows default to a quota release.
	if _, err := s.db.Exec("ALTER TABLE quota_resets DROP COLUMN local_pause"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1)); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var v, flag int
	s.db.QueryRow("PRAGMA user_version").Scan(&v)
	if err := s.db.QueryRow("SELECT local_pause FROM quota_resets").Scan(&flag); err != nil || flag != 0 || v != len(migrations) {
		t.Fatal(v, flag, err)
	}
}
