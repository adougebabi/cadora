package api

import (
	"cadora/internal/store"
	"net/http/httptest"
	"testing"
	"time"
)

func t806APIStore(t *testing.T) *store.Store {
	t.Helper()
	s, e := store.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	s.Now = func() time.Time { return time.UnixMilli(1) }
	s.OnChange = func(...string) {}
	if _, e = s.CreateProject("p1", "一", "acme/one", "main"); e != nil {
		t.Fatal(e)
	}
	if _, e = s.CreateProject("p2", "二", "acme/two", "main"); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { s.Close() })
	return s
}
func TestCadoraIssueIsolationHTTP(t *testing.T) {
	s := t806APIStore(t)
	for _, p := range []string{"p1", "p2"} {
		_, _, _, e := s.BeginCadoraIssue(p, store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: p, Body: "公开", Fields: "{}", Repo: "adougebabi/cadora"})
		if e != nil {
			t.Fatal(e)
		}
	}
	a, e := s.ListCadoraIssues("p1")
	if e != nil || len(a) != 1 || a[0].ProjectID != "p1" {
		t.Fatalf("%+v %v", a, e)
	}
}
func TestCadoraIssueSettings(t *testing.T) {
	s := t806APIStore(t)
	if e := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "secret-token"}); e != nil {
		t.Fatal(e)
	}
	srv := &Server{Store: s}
	out, e := srv.getCadoraSettings(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil), nil)
	if e != nil {
		t.Fatal(e)
	}
	m := out.(map[string]any)
	for _, field := range []string{"hasToken", "tokenMasked", "updatedAt"} {
		if _, exists := m[field]; exists {
			t.Errorf("settings contains legacy field %q", field)
		}
	}
}
