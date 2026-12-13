package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

// Schema added after v36, newest first, so a complete database can be rolled
// back to what an older release left behind.
const (
	undoV39 = `DROP TABLE step_skips;`
	undoV38 = `DROP TRIGGER dependency_project; DROP TRIGGER dependency_queue; DROP TRIGGER dependency_run;
		DROP TRIGGER dependency_task; DROP TRIGGER dependency_bot_added; DROP TRIGGER dependency_bot;
		DROP TABLE dependency_watch; DROP INDEX active_pm_report; ALTER TABLE decisions DROP COLUMN report_key;`
	dropWaits  = `DROP TABLE task_waits;`
	dropHotfix = `ALTER TABLE projects DROP COLUMN hotfix_main; ALTER TABLE projects DROP COLUMN hotfix_space;
		ALTER TABLE projects DROP COLUMN hotfix_until; ALTER TABLE projects DROP COLUMN hotfix_decision;`
)

// Every database an older release can leave behind upgrades, keeps its
// records, and hands the queued run to the space.
func TestOldDatabasesUpgradeAndClaimWork(t *testing.T) {
	for _, tc := range []struct {
		name    string
		version int
		change  string
		kept    bool // task_waits and hotfix values survive
	}{
		{"early v36 without leftovers", 36, undoV39 + undoV38 + dropWaits + dropHotfix, false},
		{"early v36 with task_waits only", 36, undoV39 + undoV38 + dropHotfix, false},
		{"early v36 missing two columns", 36, undoV39 + undoV38 +
			`ALTER TABLE projects DROP COLUMN hotfix_until; ALTER TABLE projects DROP COLUMN hotfix_decision;`, false},
		{"v37 from early v36", 37, undoV39 + undoV38 + dropWaits + dropHotfix, false},
		{"v39 from early v36", 39, dropWaits + dropHotfix, false},
		{"complete v36", 36, undoV39 + undoV38, true},
		{"complete v39", 39, "", true},
		{"already repaired v40", 40, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "control.db")
			s, err := store.Open(path)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.CreateProject("cadora", "Cadora", "file:///tmp/cadora.git", "dev"); err != nil {
				t.Fatal(err)
			}
			code, err := s.CreateInvite()
			if err != nil {
				t.Fatal(err)
			}
			sp, token, err := s.JoinSpace(code, "VPS", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{"claude", "script"}})
			if err != nil {
				t.Fatal(err)
			}
			if err := s.AssignSpace("cadora", sp); err != nil {
				t.Fatal(err)
			}
			waiting, err := s.CreateTask("cadora", store.NewTask{Title: "waiting", Bot: "cadora-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			task, err := s.CreateTask("cadora", store.NewTask{Title: "ready", Bot: "cadora-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			history, err := s.Messages("group:cadora")
			if err != nil || len(history) == 0 {
				t.Fatalf("history: %v %v", history, err)
			}
			if err := s.Close(); err != nil {
				t.Fatal(err)
			}

			db, err := sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			exec := func(q string, args ...any) {
				t.Helper()
				if _, err := db.Exec(q, args...); err != nil {
					t.Fatal(err)
				}
			}
			// The first task waits on a dependency that never finishes, so the
			// space must get the second one and task_waits is left alone.
			exec(`UPDATE tasks SET deps='["T-404"]', queue_manual=1 WHERE id=?`, waiting.ID)
			exec(`INSERT INTO task_waits(task_id,cause,message_id,checks) SELECT ?,'deps',id,7 FROM messages LIMIT 1`, waiting.ID)
			exec(`UPDATE projects SET hotfix_main='sha',hotfix_space='sp',hotfix_until=123,hotfix_decision='D-1'`)
			exec(tc.change)
			exec(fmt.Sprintf("PRAGMA user_version=%d", tc.version))
			leftovers := schemaOf(t, db, "task_waits", "projects")

			var after string
			for open := range 2 { // The second start must find nothing to do.
				s, err = store.Open(path)
				if err != nil {
					t.Fatalf("open %d: %v", open+1, err)
				}
				var version int
				if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 40 {
					t.Fatalf("version=%d err=%v", version, err)
				}
				got := schemaOf(t, db, "task_waits", "projects")
				if tc.kept && got != leftovers {
					t.Fatalf("complete schema changed:\n%s\n---\n%s", leftovers, got)
				}
				if open == 1 && got != after {
					t.Fatal("second start changed the schema")
				}
				after = got
				var waits int
				var main, space, decision string
				var until int64
				if err := db.QueryRow(`SELECT (SELECT count(*) FROM task_waits), hotfix_main, hotfix_space, hotfix_until, hotfix_decision
					FROM projects`).Scan(&waits, &main, &space, &until, &decision); err != nil {
					t.Fatal(err)
				}
				if tc.kept && (waits != 1 || main != "sha" || space != "sp" || until != 123 || decision != "D-1") {
					t.Fatalf("records lost: waits=%d hotfix=%q %q %d %q", waits, main, space, until, decision)
				}
				if got, err := s.Messages("group:cadora"); err != nil || !reflect.DeepEqual(got, history) {
					t.Fatalf("history changed: %v", err)
				}
				if open == 0 {
					s.Close()
				}
			}
			defer s.Close()

			req := httptest.NewRequest("POST", "/space/v1/next", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			(&api.Server{Store: s, Events: events.New()}).Handler(nil).ServeHTTP(w, req)
			var spec store.RunSpec
			if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &spec) != nil || spec.TaskID != task.ID {
				t.Fatalf("next: %d %s", w.Code, w.Body.String())
			}
		})
	}
}

// schemaOf returns the CREATE statements of the named tables.
func schemaOf(t *testing.T, db *sql.DB, tables ...string) string {
	t.Helper()
	var out []string
	for _, name := range tables {
		var ddl string
		if err := db.QueryRow(`SELECT sql FROM sqlite_schema WHERE type='table' AND name=?`, name).Scan(&ddl); err != nil && err != sql.ErrNoRows {
			t.Fatal(err)
		}
		out = append(out, ddl)
	}
	return strings.Join(out, "\n")
}
