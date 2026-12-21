package store

import (
	"strconv"
	"strings"
	"testing"
)

// apiEngineMigration is the migration that adds the api_engine table (T-216): the last one at the time of
// writing. Found by content, not by number: the number is taken at merge time (rule db-migration-idempotent-next-number).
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

func TestRetiredCLIMode(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/demo.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "test", 1, nil, Detected{Engines: []string{"claude", "api"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	task, err := s.CreateTask("demo", NewTask{Title: "legacy", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE tasks SET engine_mode='api' WHERE id=?", task.ID)
	exec(`INSERT INTO config(key,value) VALUES('engine_api','{"claude":{"mode":"api","key":"legacy"}}')`)
	exec("INSERT INTO engine_accounts(space_id,engine,state) VALUES(?,'Claude Code API','ok')", sp)
	exec("INSERT INTO api_engine(id,model) VALUES(1,'keep')")
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID || run.Engine.Key != "claude" || run.Engine.API != nil {
		t.Fatalf("run %+v: %v", run, err)
	}
	for i, m := range migrations {
		if !strings.Contains(m, "DELETE FROM config WHERE key = 'engine_api'") {
			continue
		}
		exec("PRAGMA user_version = " + strconv.Itoa(i))
		if err := s.migrate(); err != nil {
			t.Fatal(err)
		}
		exec(m)
		var ok bool
		err = s.db.QueryRow(`SELECT NOT EXISTS(SELECT 1 FROM config WHERE key='engine_api')
 AND NOT EXISTS(SELECT 1 FROM engine_accounts WHERE engine='Claude Code API')
 AND EXISTS(SELECT 1 FROM engine_accounts WHERE engine='Claude Code')
 AND EXISTS(SELECT 1 FROM api_engine WHERE model='keep')
 AND EXISTS(SELECT 1 FROM tasks WHERE id=? AND engine_mode='api')`, task.ID).Scan(&ok)
		if err != nil || !ok {
			t.Fatalf("migration: %v %v", ok, err)
		}
		return
	}
	t.Fatal("missing CLI mode migration")
}
