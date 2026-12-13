package store

import (
	"database/sql"
	"strconv"
	"strings"
	"testing"
)

func TestAPIEngineInstancesMigration(t *testing.T) {
	var previous int
	for i, migration := range migrations {
		if strings.Contains(migration, "CREATE TABLE IF NOT EXISTS api_engine_instances") {
			previous = i
			break
		}
	}
	if previous == 0 {
		t.Fatal("missing API engine instances migration")
	}
	for _, start := range []int{1, previous} {
		t.Run("from_v"+strconv.Itoa(start), func(t *testing.T) {
			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			db.SetMaxOpenConns(1)
			s := &Store{db: db}
			for _, migration := range migrations[:start] {
				s.testExec(t, migration)
			}
			s.testExec(t, "PRAGMA user_version = "+strconv.Itoa(start))
			if start == previous {
				s.testExec(t, `INSERT INTO api_engine(id,protocol,base_url,api_key,model,updated)
					VALUES(1,'openai','https://example.org/v1','test-key','model-a',123)`)
			}
			if err := s.migrate(); err != nil {
				t.Fatal(err)
			}
			check := func(query string) {
				t.Helper()
				var ok bool
				if err := db.QueryRow(query).Scan(&ok); err != nil || !ok {
					t.Fatalf("instance check failed: %s (%v)", query, err)
				}
			}
			if start == previous {
				check(`SELECT count(*)=1 AND name='API 引擎' AND protocol='openai'
					AND base_url='https://example.org/v1' AND api_key='test-key' AND model='model-a'
					AND updated=123 AND max_concurrency=1 AND enabled=1 FROM api_engine_instances`)
				s.testExec(t, "UPDATE api_engine_instances SET name='edited', enabled=0")
			} else {
				check("SELECT count(*)=0 FROM api_engine_instances")
			}
			s.testExec(t, "INSERT INTO api_engine_instances(name,max_concurrency) VALUES('second',3)")
			s.testExec(t, migrations[previous])
			check("SELECT count(*)=1 FROM api_engine_instances WHERE name='second' AND max_concurrency=3")
			if start == previous {
				check("SELECT count(*)=2 AND sum(name='edited' AND enabled=0)=1 FROM api_engine_instances")
			} else {
				check("SELECT count(*)=1 FROM api_engine_instances")
			}
		})
	}
}
