package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/seed"
	"cadora/internal/store"
)

func TestQuotaResetSession(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	dir := t.TempDir()
	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	session, err := st.Login("me", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: dir}).Handler(nil)
	req := httptest.NewRequest("POST", "/api/v1/spaces/demo-node-amber/quota-reset", strings.NewReader(`{"engine":"Codex"}`))
	req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	req.Header.Set("X-CSRF-Token", session.CSRF)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatal(rec.Code, rec.Body.String())
	}
	spaces, err := st.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		for _, e := range sp.Engines {
			if sp.ID == "demo-node-amber" && e.Name == "Codex" && len(e.Resets) == 1 && e.Resets[0].User == "me" && e.State == "ok" {
				return
			}
		}
	}
	t.Fatal("session user missing from reset history")
}
