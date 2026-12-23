package store_test

// cadora: T-743 C3

import (
	"testing"

	"cadora/internal/store"
)

// A refused .cadora skeleton is kept in the access-check result with its reason, marked advisory, alongside
// the passing checks: the project's check result reports the reason without failing the access checks.
func TestSkeletonFailureKeptInCheckResult(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	reason := "main 分支刚有新提交（git 冲突），没写入 .cadora 骨架，下次检查会再试"
	items := []store.CheckItem{
		{Key: "read", OK: true}, {Key: "target", OK: true}, {Key: "push", OK: true},
		{Key: "go", OK: true}, {Key: "node", OK: true}, {Key: "pm", OK: true}, {Key: "browser", OK: true}, {Key: "host", OK: true}, {Key: "gh", OK: true},
		{Key: "skeleton", Advisory: true, Detail: reason},
	}
	if err := s.SaveCheck(sp, "demo", items, []string{"main"}, nil); err != nil {
		t.Fatalf("saving 10 items with the skeleton: %v", err)
	}
	checks, err := s.ProjectChecks("demo")
	if err != nil || len(checks) != 1 {
		t.Fatalf("checks: %v %+v", err, checks)
	}
	var found bool
	for _, it := range checks[0].Items {
		switch {
		case it.Key == "skeleton":
			found = true
			if it.OK || !it.Advisory || it.Detail != reason {
				t.Fatalf("skeleton item: %+v", it)
			}
		case !it.OK:
			t.Fatalf("another item failed: %+v", it)
		}
	}
	if !found {
		t.Fatalf("skeleton item not kept: %+v", checks[0].Items)
	}
}
