package api_test

import (
	"path/filepath"
	"testing"
	"time"

	"cadora/internal/store"
)

// cadora: T-928 C2, C4, C5
// Past the timeout the checks endpoint answers 200 with a reason, the same on every read; ?space= retries one space.
func TestSpaceCheckTimeoutHTTP(t *testing.T) {
	s, err := store.Open(filepath.Join(t.TempDir(), "check.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	store.PasswordRounds = 1000
	if err := s.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	c := loggedInQueueClient(t, s)
	if _, err := s.CreateProject("demo", "demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"a", "b"} {
		invite, err := s.CreateInvite()
		if err != nil {
			t.Fatal(err)
		}
		sp, _, err := s.JoinSpace(invite, name, 1, nil, store.Detected{})
		if err != nil {
			t.Fatal(err)
		}
		if err := s.AssignSpace("demo", sp); err != nil {
			t.Fatal(err)
		}
	}
	const path = "/api/v1/projects/demo/checks"
	read := func() (a, b map[string]any) {
		t.Helper()
		code, _, list := c.do("GET", path, "")
		if code != 200 || len(list) != 2 {
			t.Fatalf("GET checks = %d %v", code, list)
		}
		return list[0].(map[string]any), list[1].(map[string]any)
	}
	if a, _ := read(); a["pending"] != true || a["failure"] != nil {
		t.Fatalf("within the timeout: %v", a)
	}
	now := time.Now()
	s.Now = func() time.Time { return now.Add(store.MaxCheckTimeout) }
	for range 2 {
		a, b := read()
		for _, got := range []map[string]any{a, b} {
			failure, _ := got["failure"].(map[string]any)
			if got["pending"] != false || failure["code"] == "" || failure["message"] == "" || failure == nil {
				t.Fatalf("after the timeout: %v", got)
			}
		}
	}
	if code, body, _ := c.do("POST", path+"?space=a", ""); code != 200 {
		t.Fatalf("retry = %d %v", code, body)
	}
	if a, b := read(); a["pending"] != true || b["pending"] != false {
		t.Fatalf("only a is checked again: %v %v", a, b)
	}
	if code, _, _ := c.do("POST", path+"?space=nope", ""); code != 404 {
		t.Fatalf("unknown space = %d", code)
	}
}
