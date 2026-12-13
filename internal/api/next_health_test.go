package api_test

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

// T-180: /space/v1/next outcomes are recorded per space; an empty long poll (204) is a success,
// a 500 is a failed attempt to take work, and /healthz stays a plain liveness check.
func TestNextRecordsDispatchHealth(t *testing.T) {
	defer func(d time.Duration) { api.NextPoll = d }(api.NextPoll)
	api.NextPoll = 50 * time.Millisecond
	path := filepath.Join(t.TempDir(), "control.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/demo.git", "dev"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, token, err := s.JoinSpace(code, "VPS", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	h := (&api.Server{Store: s, Events: events.New()}).Handler(nil)
	next := func() int {
		req := httptest.NewRequest("POST", "/space/v1/next", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		return w.Code
	}

	if c := next(); c != http.StatusNoContent {
		t.Fatalf("empty poll: %d", c)
	}
	if d := s.Dispatch(sp); d.LastOK == 0 || d.Failures != 0 {
		t.Fatalf("204 should be recorded as ok: %+v", d)
	}

	// Break what /next reads (the 12-13 outage: a column the dispatch query needs is missing).
	if _, err := s.CreateTask("demo", store.NewTask{Title: "任务一", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("ALTER TABLE tasks RENAME COLUMN deps TO deps_gone"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < store.DispatchFailAfter; i++ {
		if c := next(); c < 500 {
			t.Fatalf("broken /next answered %d", c)
		}
	}
	if d := s.Dispatch(sp); !d.Abnormal() || d.LastStatus < 500 || d.LastError == "" || d.LastErrorAt == 0 {
		t.Fatalf("failures not recorded: %+v", d)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("/healthz stays a liveness check: %d", w.Code)
	}

	if _, err := db.Exec("ALTER TABLE tasks RENAME COLUMN deps_gone TO deps"); err != nil {
		t.Fatal(err)
	}
	if c := next(); c != http.StatusOK {
		t.Fatalf("repaired /next: %d", c)
	}
	if d := s.Dispatch(sp); d.Abnormal() || d.Failures != 0 {
		t.Fatalf("a normal answer should clear the failures: %+v", d)
	}
}
