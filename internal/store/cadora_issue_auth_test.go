package store

import (
	"errors"
	"slices"
	"testing"
	"time"
)

func TestCadoraIssueAuthLifecycle(t *testing.T) {
	s := issueTestStore(t)
	if got, err := s.CadoraIssueAuth(); err != nil || got != nil {
		t.Fatal("authorization should be absent on a new store", err)
	}
	if _, err := s.db.Exec("INSERT INTO config(key,value) VALUES(?,?)", cadoraIssuesConfigKey, `{"token":"legacy-pat","updated":1}`); err != nil {
		t.Fatal(err)
	}
	auth := CadoraIssueAuth{
		ConnID: "supplied-id", Rev: 40, AccessToken: "first-access", RefreshToken: "first-refresh",
		AccessExpires: 2_000_000, RefreshExpires: 3_000_000,
	}
	if err := s.ConnectCadoraIssueAuth(auth); err != nil {
		t.Fatal(err)
	}
	got := mustReadCadoraIssueAuth(t, s)
	if got.ConnID == "" || got.ConnID == auth.ConnID {
		t.Fatal("connect should generate its own connection ID")
	}
	auth.ConnID, auth.Rev = got.ConnID, 1
	auth.ConnectedAt, auth.Updated = s.now(), s.now()
	if *got != auth {
		t.Fatal("initial authorization fields did not round trip")
	}
	var raw string
	if err := s.db.QueryRow("SELECT value FROM config WHERE key='cadora_issues_github'").Scan(&raw); err != nil {
		t.Fatal(err)
	}

	s.Now = func() time.Time { return time.UnixMilli(1_001_000) }
	if err := s.SetCadoraIssueLogin(auth.ConnID, "octocat"); err != nil {
		t.Fatal(err)
	}
	auth.Login, auth.Updated = "octocat", s.now()
	if *mustReadCadoraIssueAuth(t, s) != auth {
		t.Fatal("login update did not preserve the authorization")
	}
	if err := s.MarkCadoraIssueReauth(auth.ConnID, auth.Rev, "请重新连接"); err != nil {
		t.Fatal(err)
	}
	auth.Reauth, auth.ReauthReason = true, "请重新连接"
	if *mustReadCadoraIssueAuth(t, s) != auth {
		t.Fatal("reauthorization state did not round trip")
	}

	s.Now = func() time.Time { return time.UnixMilli(1_002_000) }
	if err := s.RotateCadoraIssueAuth(auth.ConnID, auth.Rev, "new-access", "new-refresh", 0, 4_000_000); err != nil {
		t.Fatal(err)
	}
	auth.AccessToken, auth.RefreshToken = "new-access", "new-refresh"
	auth.AccessExpires, auth.RefreshExpires = 0, 4_000_000
	auth.Reauth, auth.ReauthReason = false, ""
	auth.Rev++
	auth.Updated = s.now()
	if *mustReadCadoraIssueAuth(t, s) != auth {
		t.Fatal("rotation should update the credentials, expiration, revision and reauthorization state")
	}

	for range 2 {
		if err := s.DisconnectCadoraIssueAuth(); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := s.CadoraIssueAuth(); err != nil || got != nil {
		t.Fatal("authorization should be absent after disconnect", err)
	}
	var remaining int
	if err := s.db.QueryRow("SELECT count(*) FROM config WHERE key IN ('cadora_issues_github', 'cadora_issues')").Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("disconnect left %d authorization keys, error %v", remaining, err)
	}
}

func TestCadoraIssueAuthRotateRejectsStale(t *testing.T) {
	s := issueTestStore(t)
	first := CadoraIssueAuth{AccessToken: "first-access"}
	if err := s.ConnectCadoraIssueAuth(first); err != nil {
		t.Fatal(err)
	}
	old := mustReadCadoraIssueAuth(t, s)
	rotate := func() error {
		return s.RotateCadoraIssueAuth(old.ConnID, old.Rev, "rotated-access", "rotated-refresh", 0, 0)
	}

	results := make(chan error, 2)
	for range 2 {
		go func() { results <- rotate() }()
	}
	successes := 0
	for range 2 {
		switch err := <-results; {
		case err == nil:
			successes++
		case !errors.Is(err, ErrCadoraAuthChanged):
			t.Fatal(err)
		}
	}
	rotated := mustReadCadoraIssueAuth(t, s)
	if successes != 1 || rotated.Rev != old.Rev+1 || rotated.AccessToken != "rotated-access" {
		t.Fatal("exactly one rotation should succeed for a given revision")
	}
	if err := s.MarkCadoraIssueReauth(old.ConnID, old.Rev, "stale"); !errors.Is(err, ErrCadoraAuthChanged) {
		t.Fatalf("stale reauthorization flag should be rejected, got %v", err)
	}
	if *mustReadCadoraIssueAuth(t, s) != *rotated {
		t.Fatal("stale reauthorization mark modified the current authorization")
	}

	if err := s.DisconnectCadoraIssueAuth(); err != nil {
		t.Fatal(err)
	}
	if err := rotate(); !errors.Is(err, ErrCadoraAuthChanged) {
		t.Fatalf("rotation after disconnect should be rejected, got %v", err)
	}
	if auth, err := s.CadoraIssueAuth(); err != nil || auth != nil {
		t.Fatal("stale rotation restored the disconnected authorization", err)
	}

	if err := s.ConnectCadoraIssueAuth(CadoraIssueAuth{AccessToken: "replacement-access", Login: "replacement"}); err != nil {
		t.Fatal(err)
	}
	replacement := mustReadCadoraIssueAuth(t, s)
	if replacement.ConnID == old.ConnID || replacement.Rev != old.Rev {
		t.Fatal("replacement should use a fresh connection ID with revision 1")
	}
	for _, err := range []error{
		rotate(),
		s.SetCadoraIssueLogin(old.ConnID, "stale"),
		s.MarkCadoraIssueReauth(old.ConnID, old.Rev, "stale"),
	} {
		if !errors.Is(err, ErrCadoraAuthChanged) {
			t.Fatalf("update for a replaced connection should be rejected, got %v", err)
		}
	}
	if *mustReadCadoraIssueAuth(t, s) != *replacement {
		t.Fatal("stale updates modified the replacement authorization")
	}
}

func TestCadoraIssueAuthNotifies(t *testing.T) {
	s := issueTestStore(t)
	var notifications int
	var observed *CadoraIssueAuth
	s.OnChange = func(topics ...string) {
		if !slices.Equal(topics, []string{TopicIssues}) {
			t.Errorf("expected issues notification, got %v", topics)
		}
		notifications++
		var err error
		observed, err = s.CadoraIssueAuth()
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := s.ConnectCadoraIssueAuth(CadoraIssueAuth{AccessToken: "access"}); err != nil || notifications != 1 || observed == nil {
		t.Fatal("connect should announce committed authorization", err)
	}
	id, rev := observed.ConnID, observed.Rev
	if err := s.SetCadoraIssueLogin(id, "octocat"); err != nil || notifications != 2 || observed.Login != "octocat" {
		t.Fatal("login should announce the committed login", err)
	}
	if err := s.RotateCadoraIssueAuth(id, rev, "rotated", "refresh", 0, 0); err != nil || notifications != 3 || observed.Rev != rev+1 {
		t.Fatal("rotation should announce the committed revision", err)
	}
	if err := s.MarkCadoraIssueReauth(id, rev, "stale"); !errors.Is(err, ErrCadoraAuthChanged) || notifications != 3 {
		t.Fatal("a rejected update should leave notifications untouched", err)
	}
	if err := s.MarkCadoraIssueReauth(id, rev+1, "expired"); err != nil || notifications != 4 || !observed.Reauth {
		t.Fatal("reauthorization flag should be announced after commit", err)
	}
	if err := s.DisconnectCadoraIssueAuth(); err != nil || notifications != 5 || observed != nil {
		t.Fatal("disconnect should announce removal after commit", err)
	}
}

func mustReadCadoraIssueAuth(t *testing.T, s *Store) *CadoraIssueAuth {
	t.Helper()
	auth, err := s.CadoraIssueAuth()
	if err != nil || auth == nil {
		t.Fatal("expected stored authorization", err)
	}
	return auth
}
