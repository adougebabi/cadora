package store_test

// cadora: T-928 C1, C2, C4, C5

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

func TestAccessCheckConcludesWithinTimeout(t *testing.T) {
	s, clock, sp, _ := spaceSetup(t)
	hello := func() []store.CheckWant {
		t.Helper()
		r, err := s.Hello(sp, "v1", store.Detected{}, nil)
		if err != nil {
			t.Fatal(err)
		}
		return r.Checks
	}
	check := func() store.ProjectCheck {
		t.Helper()
		list, err := s.ProjectChecks("demo")
		if err != nil || len(list) != 1 {
			t.Fatalf("checks: %+v, %v", list, err)
		}
		return list[0]
	}
	failed := func(code string) {
		t.Helper()
		c := check()
		if c.Pending || c.Failure == nil || c.Failure.Code != code || c.Failure.Message == "" || len(c.Items) != 0 {
			t.Fatalf("want failure %s, got %+v %+v", code, c, c.Failure)
		}
	}

	// A newly assigned space is on the clock at once, even if it never says hello.
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	clock.add(20 * time.Second)
	if c := check(); !c.Pending || c.WaitedMs != 20_000 || c.TimeoutMs != store.DefaultCheckTimeout.Milliseconds() {
		t.Fatalf("in progress: %+v", c)
	}
	clock.add(30 * time.Second)
	failed("no_version")

	if len(hello()) != 1 {
		t.Fatal("the space was not asked")
	}
	failed("no_result") // handed out late: the conclusion does not go back to pending

	items := []store.CheckItem{{Key: "read", OK: true}}
	if err := s.SaveCheck(sp, "demo", items, nil, nil); err != nil {
		t.Fatal(err)
	}
	if c := check(); c.Pending || c.Failure != nil || len(c.Items) != 1 {
		t.Fatalf("a late answer replaces the failure: %+v", c)
	}

	// A retry restarts the clock; nobody picks it up.
	if err := s.RecheckProject("demo", sp); err != nil {
		t.Fatal(err)
	}
	if c := check(); !c.Pending || c.WaitedMs != 0 {
		t.Fatalf("after a retry: %+v", c)
	}
	clock.add(store.DefaultCheckTimeout)
	failed("not_picked")
	if err := s.RecheckProject("demo", "nope"); code(err) != "NOT_FOUND" {
		t.Fatalf("unknown space: %v", err)
	}

	// An offline space needs no waiting.
	clock.add(store.SpaceOfflineAfter)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if err := s.RecheckProject("demo", ""); err != nil {
		t.Fatal(err)
	}
	failed("offline")
	if c := check(); !strings.Contains(c.Failure.Message, "节点无响应") {
		t.Fatalf("message: %s", c.Failure.Message)
	}
}

func TestCheckTimeoutIsBounded(t *testing.T) {
	s := open(t)
	for in, want := range map[time.Duration]time.Duration{
		0: store.DefaultCheckTimeout, time.Second: store.MinCheckTimeout, 20 * time.Second: 20 * time.Second, time.Hour: store.MaxCheckTimeout,
	} {
		if got := s.SetCheckTimeout(in); got != want {
			t.Errorf("SetCheckTimeout(%v) = %v, want %v", in, got, want)
		}
	}
}
