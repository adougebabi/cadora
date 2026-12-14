package store

import (
	"strconv"
	"testing"
)

// The T-303 migration (found by content, its number is taken at merge time) runs on a database one
// version behind, on one where some of its columns already exist, and again with nothing pending.
func TestBotPauseMigrationIdempotent(t *testing.T) {
	version := 0
	for i, m := range migrations {
		if m == schemaV48 {
			version = i + 1
		}
	}
	if version == 0 {
		t.Fatal("bot pause migration not registered")
	}
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, col := range []string{"probe_at", "probe_note", "probes"} {
		if _, err := s.db.Exec("ALTER TABLE engine_accounts DROP COLUMN " + col); err != nil {
			t.Fatal(err)
		}
	}
	// limit_bot is left in place: a database that ran part of it before.
	if _, err := s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1)); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var n int
	s.db.QueryRow(`SELECT count(*) FROM pragma_table_info('engine_accounts') WHERE name IN ('limit_bot','probe_at','probe_note','probes')`).Scan(&n)
	if n != 4 {
		t.Fatalf("columns after migration: %d", n)
	}
}
