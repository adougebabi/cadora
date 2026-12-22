package api_test

import (
	"database/sql"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

// T-170 supplement: the 12-13 outage. The control plane answers, but a column /space/v1/next reads is
// missing, so every poll fails with 500. Diagnosis must call that unhealthy, say it is /next failing
// (not the scheduler idling), and show the real error behind the bare "internal error" response.
func TestDiagnoseSeesNextFailing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("cadora", "Cadora", "file:///tmp/cadora.git", "dev"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, token, err := s.JoinSpace(code, "VPS", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("cadora", sp)
	if _, err := s.CreateTask("cadora", store.NewTask{Title: "test", Bot: "cadora-dev-1"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`ALTER TABLE tasks DROP COLUMN changed_files`); err != nil {
		t.Fatal(err)
	}
	handler := (&api.Server{Store: s, Events: events.New()}).Handler(nil)
	for range store.NextFailStreak {
		req := httptest.NewRequest("POST", "/space/v1/next", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		// T-674: a failed dispatch read is a retryable 503 that names the stage, not a bare 500.
		if w.Code != 503 || !strings.Contains(w.Body.String(), "查询候选运行") {
			t.Fatalf("next: %d %s", w.Code, w.Body.String())
		}
	}
	d := s.Diagnose("cadora")
	if d.Verdict != "unhealthy" || d.Cause != store.CauseNextError || len(d.Issues) == 0 {
		t.Fatalf("diagnosis: %+v", d)
	}
	is := d.Issues[0]
	if is.Endpoint != store.NextEndpoint || !strings.Contains(is.Error, "HTTP 503") || !strings.Contains(is.Error, "changed_files") || is.FirstSeen == "" {
		t.Fatalf("issue: %+v", is)
	}
	if d.Scheduler.LastAdvance == "" || d.Spaces == nil || d.Spaces.Online != 1 {
		t.Fatalf("control plane looks fine meanwhile: %+v %+v", d.Scheduler, d.Spaces)
	}
}
