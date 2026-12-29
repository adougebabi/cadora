package store

import "testing"

func TestDropLegacyCadoraIssueToken(t *testing.T) {
	s := issueTestStore(t)
	if _, err := s.db.Exec("INSERT INTO config(key,value) VALUES(?,?)", cadoraIssuesConfigKey, `{"token":"legacy-pat","updated":1}`); err != nil {
		t.Fatal(err)
	}
	if err := s.ConnectCadoraIssueAuth(CadoraIssueAuth{AccessToken: "access", RefreshToken: "refresh", Login: "octocat"}); err != nil {
		t.Fatal(err)
	}
	auth := mustReadCadoraIssueAuth(t, s)
	_, issue, _, err := s.BeginCadoraIssue("p1", testIssueInput("反馈记录"))
	if err != nil {
		t.Fatal(err)
	}
	before, err := s.GetCadoraIssue("p1", issue.ID)
	if err != nil {
		t.Fatal(err)
	}
	version := func() int {
		t.Helper()
		var v int
		if err := s.db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	oldVersion := version()

	if deleted, err := s.DropLegacyCadoraIssueToken(); err != nil || !deleted {
		t.Fatalf("first cleanup: deleted=%v, err=%v", deleted, err)
	}
	generation := s.Generation()
	if deleted, err := s.DropLegacyCadoraIssueToken(); err != nil || deleted {
		t.Fatalf("second cleanup: deleted=%v, err=%v", deleted, err)
	}
	if s.Generation() != generation {
		t.Fatal("repeated cleanup changed the store generation")
	}
	var remaining int
	if err := s.db.QueryRow("SELECT count(*) FROM config WHERE key=?", cadoraIssuesConfigKey).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("legacy rows remaining: %d, err=%v", remaining, err)
	}
	if *mustReadCadoraIssueAuth(t, s) != *auth {
		t.Fatal("cleanup changed the GitHub authorization")
	}
	if after, err := s.GetCadoraIssue("p1", issue.ID); err != nil || *after != *before {
		t.Fatalf("cleanup changed the feedback record: %+v, err=%v", after, err)
	}
	if got := version(); got != oldVersion {
		t.Fatalf("schema version changed from %d to %d", oldVersion, got)
	}
}
