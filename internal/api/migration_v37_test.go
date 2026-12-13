package api_test

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

func TestV37EarlyDatabaseNextAndHistory(t *testing.T) {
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
	task, err := s.CreateTask("cadora", store.NewTask{Title: "test", Bot: "cadora-dev-1"})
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
	// The fixture was created by the current binary. Repair must bring it
	// back to that version, including all migrations after v37.
	var current int
	if err := db.QueryRow("PRAGMA user_version").Scan(&current); err != nil || current < 37 {
		t.Fatalf("initial version=%d err=%v", current, err)
	}
	if _, err := db.Exec(`DROP TABLE task_waits;
		ALTER TABLE projects DROP COLUMN hotfix_main;
		ALTER TABLE projects DROP COLUMN hotfix_space;
		ALTER TABLE projects DROP COLUMN hotfix_until;
		ALTER TABLE projects DROP COLUMN hotfix_decision;
		PRAGMA user_version=36`); err != nil {
		t.Fatal(err)
	}
	s, err = store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != current {
		t.Fatalf("version=%d err=%v", version, err)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM projects WHERE hotfix_main='' AND hotfix_space='' AND hotfix_until=0
		AND hotfix_decision='' AND NOT EXISTS(SELECT 1 FROM task_waits)`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("repaired projects=%d err=%v", count, err)
	}
	if got, err := s.Messages("group:cadora"); err != nil || !reflect.DeepEqual(got, history) {
		t.Fatalf("history changed: %v %v", got, err)
	}
	req := httptest.NewRequest("POST", "/space/v1/next", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	(&api.Server{Store: s, Events: events.New()}).Handler(nil).ServeHTTP(w, req)
	var spec store.RunSpec
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &spec) != nil || spec.TaskID != task.ID {
		t.Fatalf("next: %d %s", w.Code, w.Body.String())
	}
}
