package store

import (
	"strconv"
	"strings"
	"testing"
)

// apiEngineMigration is the migration that adds the api_engine table (T-216): the last one at the time of
// writing. Found by content, not by number: the number is taken at merge time (rules/db-migrations).
func apiEngineMigration(t *testing.T) (version int, sql string) {
	t.Helper()
	for i, m := range migrations {
		if strings.Contains(m, "CREATE TABLE IF NOT EXISTS api_engine") {
			return i + 1, m
		}
	}
	t.Fatal("no migration creates api_engine")
	return 0, ""
}

// The API engine migration runs on a database at the previous version, again on one that already has the
// table (idempotent, data kept), and leaves the saved settings alone.
func TestAPIEngineMigrationIdempotent(t *testing.T) {
	version, migration := apiEngineMigration(t)
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec(`INSERT INTO api_engine(id,protocol,base_url,api_key,model) VALUES(1,'openai','https://x/v1','sk-keep','m')`); err != nil {
		t.Fatal(err)
	}
	// Replaying the migration on a database that has it changes nothing.
	if _, err := s.db.Exec(migration); err != nil {
		t.Fatalf("second run: %v", err)
	}
	var key string
	if err := s.db.QueryRow("SELECT api_key FROM api_engine WHERE id=1").Scan(&key); err != nil || key != "sk-keep" {
		t.Fatalf("kept %q %v", key, err)
	}
	// A database one version behind: upgraded through migrate, then opened again with nothing pending.
	if _, err := s.db.Exec("DROP TABLE api_engine"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("PRAGMA user_version = " + strconv.Itoa(version-1)); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	var v, n int
	s.db.QueryRow("PRAGMA user_version").Scan(&v)
	s.db.QueryRow("SELECT count(*) FROM sqlite_schema WHERE name='api_engine'").Scan(&n)
	if v != len(migrations) || n != 1 {
		t.Fatalf("version %d, table %d", v, n)
	}
	// Only one row can exist.
	if _, err := s.db.Exec("INSERT INTO api_engine(id) VALUES(2)"); err == nil {
		t.Fatal("second settings row accepted")
	}
}

// A database at the previous version whose api_engine table went missing is reported, naming the migration.
func TestAPIEngineSchemaCheck(t *testing.T) {
	version, _ := apiEngineMigration(t)
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.db.Exec("DROP TABLE api_engine")
	err = checkSchema(s.db, version, nil)
	if err == nil || !strings.Contains(err.Error(), "table api_engine") || !strings.Contains(err.Error(), "schema_v"+strconv.Itoa(version)+".sql") {
		t.Fatalf("check: %v", err)
	}
}
