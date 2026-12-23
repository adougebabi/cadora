package space

import (
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// A check that passed on a commit passes again on that commit without running; a failure, another commit, a
// changed check or recipe runs it again.
func TestPassedChecksAreReusedPerCommit(t *testing.T) {
	n := &Node{Dir: t.TempDir()}
	r := &Recipe{raw: []byte("checks: [go-test]")}
	c := model.Check{ID: "go-test", Run: "go test ./..."}
	if _, ok := n.cachedPass("abc1234def", r, c); ok {
		t.Fatal("nothing cached yet")
	}
	n.rememberPass("abc1234def", r, c, flow.CheckResult{ID: "go-test", Status: "fail"})
	if _, ok := n.cachedPass("abc1234def", r, c); ok {
		t.Fatal("a failure must run again")
	}
	n.rememberPass("abc1234def", r, c, flow.CheckResult{ID: "go-test", Status: "pass"})
	got, ok := n.cachedPass("abc1234def", r, c)
	if !ok || got.Status != "pass" || got.ID != "go-test" {
		t.Fatalf("cached pass: %+v %v", got, ok)
	}
	for name, try := range map[string]func() bool{
		"other commit": func() bool { _, ok := n.cachedPass("fff0000aaa", r, c); return ok },
		"changed check": func() bool {
			_, ok := n.cachedPass("abc1234def", r, model.Check{ID: "go-test", Run: "go test -race ./..."})
			return ok
		},
		"changed recipe": func() bool { _, ok := n.cachedPass("abc1234def", &Recipe{raw: []byte("other")}, c); return ok },
	} {
		if try() {
			t.Errorf("%s reused a pass", name)
		}
	}
	// It survives a restart of the space.
	again := &Node{Dir: n.Dir}
	if _, ok := again.cachedPass("abc1234def", r, c); !ok {
		t.Fatal("cache not kept on disk")
	}
}
