package api_test

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/store"
)

func TestRetiredEngineModeEndpoints(t *testing.T) {
	s, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.SetPassword("me", "test password"); err != nil {
		t.Fatal(err)
	}
	session, err := s.Login("me", "test password")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/demo.git", "main"); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "test", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	before, err := s.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	handler := (&api.Server{Store: s, Events: events.New()}).Handler(nil)
	gone := func(method, path, body string) {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
		req.Header.Set("X-CSRF-Token", session.CSRF)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != http.StatusGone || !strings.Contains(w.Body.String(), "该操作已下线") {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
	}
	for _, key := range []string{"claude", "codex", "antigravity"} {
		gone("PUT", "engines/"+key+"/api", `{"mode":"api"}`)
	}
	for _, mode := range []string{"api", "cli", ""} {
		gone("POST", "tasks/"+task.ID+"/engine-mode", `{"mode":"`+mode+`"}`)
		after, err := s.Task(task.ID)
		if err != nil || !reflect.DeepEqual(before, after) {
			t.Fatalf("task changed: %+v %v", after, err)
		}
	}
}
