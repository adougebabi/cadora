package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/store"
)

func TestDBTimingThroughHTTPRoutes(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.SetPassword("me", "diagnostic-test-password"); err != nil {
		t.Fatal(err)
	}
	session, err := st.Login("me", "diagnostic-test-password")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateProject("demo", "Demo", "file:///tmp/demo.git", "dev"); err != nil {
		t.Fatal(err)
	}
	task, err := st.CreateTask("demo", store.NewTask{Title: "任务", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	space, token, err := st.JoinSpace(invite, "space", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}

	h := (&Server{Store: st, Events: events.New()}).Handler(nil)
	get := func(path string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d %s", path, w.Code, w.Body)
		}
		return w
	}
	get("/api/v1/tasks/" + task.ID)
	get("/api/v1/conversations/group:demo/messages")
	get("/api/v1/projects/demo/overview")
	get("/api/v1/projects/demo/overview") // cached response

	prev := NextPoll
	NextPoll = time.Millisecond
	defer func() { NextPoll = prev }()
	r := httptest.NewRequest(http.MethodPost, "/space/v1/next", nil)
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusNoContent {
		t.Fatalf("/next: HTTP %d %s", w.Code, w.Body)
	}

	w = get("/api/v1/debug/requests")
	var timing struct {
		WaitScope string `json:"dbWaitMsScope"`
		Database  struct {
			Series []struct {
				Operation, Space, Stage, Result string
				Count                           uint64
			}
		}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &timing); err != nil {
		t.Fatal(err)
	}
	if timing.WaitScope == "" {
		t.Fatal("missing pool-wide wait description")
	}
	want := map[string]bool{
		"task_detail": true, "messages_page": true, "overview.tasks": true,
		"overview.spaces": true, "overview.inbox": true, "overview.spend": true,
		"/next": true, "/next.auth": true,
	}
	for _, stat := range timing.Database.Series {
		if stat.Stage != "hold" {
			continue
		}
		delete(want, stat.Operation)
		if (stat.Operation == "/next" || stat.Operation == "/next.auth") && stat.Space != space {
			t.Errorf("%s has space %q, want %q", stat.Operation, stat.Space, space)
		}
	}
	if len(want) > 0 {
		t.Errorf("missing connection timing for %v", want)
	}
}
