package space

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cadora/internal/model"
)

func TestPathMatches(t *testing.T) {
	cases := []struct {
		pattern, file string
		want          bool
	}{
		{"web/", "web/src/a.tsx", true},
		{"web/", "webx/a.tsx", false},
		{"*.go", "internal/store/runs.go", true},
		{"**/*.go", "cmd/cadora/main.go", true},
		{"*.go", "web/a.ts", false},
		{"go.mod", "go.mod", true},
		{"internal", "internal/x/y.sql", true},
		{"internal/*/x.go", "internal/a/x.go", true},
		{"", "a", false},
	}
	for _, c := range cases {
		if got := pathMatches(c.pattern, c.file); got != c.want {
			t.Errorf("pathMatches(%q, %q) = %v", c.pattern, c.file, got)
		}
	}
}

// A web-only change skips the Go checks; unknown changes run everything; checks without paths always run.
func TestSkipUntouched(t *testing.T) {
	checks := []model.Check{
		{ID: "go-test", Paths: []string{"*.go", "go.mod"}},
		{ID: "web-typecheck", Paths: []string{"web/"}},
		{ID: "smoke"},
	}
	run, skipped := skipUntouched(checks, []string{"web/src/pages/settings.tsx"})
	if len(run) != 2 || run[0].ID != "web-typecheck" || run[1].ID != "smoke" || len(skipped) != 1 || skipped[0].ID != "go-test" || skipped[0].Status != "skip" {
		t.Fatalf("run=%+v skipped=%+v", run, skipped)
	}
	if run, skipped := skipUntouched(checks, nil); len(run) != 3 || len(skipped) != 0 {
		t.Fatalf("unknown changes: run=%d skipped=%d", len(run), len(skipped))
	}
}

// No more than heavyLimit heavy steps run at once; the others wait and then run.
func TestHeavyStepsAreLimited(t *testing.T) {
	heavyPoll = 5 * time.Millisecond
	defer func(f func() int) { numCPU = f }(numCPU)
	numCPU = func() int { return 16 }
	n := &Node{Cfg: &Config{Slots: 4}}
	n.slots = 4
	if got := n.heavyLimit(); got != 2 {
		t.Fatalf("limit for 4 slots = %d, want 2", got)
	}
	// A small machine: no more than one heavy step per two CPUs, whatever the slots.
	numCPU = func() int { return 4 }
	n.slots = 8
	if got := n.heavyLimit(); got != 2 {
		t.Fatalf("limit for 8 slots on 4 CPUs = %d, want 2", got)
	}
	numCPU = func() int { return 1 }
	if got := n.heavyLimit(); got != 1 {
		t.Fatalf("limit on 1 CPU = %d, want 1", got)
	}
	numCPU = func() int { return 16 }
	n.slots = 4
	var now, peak atomic.Int32
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			release := n.acquireHeavy(context.Background(), nil, "验收")
			defer release()
			if v := now.Add(1); v > peak.Load() {
				peak.Store(v)
			}
			time.Sleep(20 * time.Millisecond)
			now.Add(-1)
		}()
	}
	wg.Wait()
	if p := peak.Load(); p > 2 || p == 0 {
		t.Fatalf("peak heavy steps = %d, limit 2", p)
	}
	n.Cfg.HeavyRuns = 3
	if got := n.heavyLimit(); got != 3 {
		t.Fatalf("configured limit = %d", got)
	}
	// The Spaces page wins over the local config; 0 there leaves it to the config.
	n.heavyRuns = 4
	if got := n.heavyLimit(); got != 4 {
		t.Fatalf("limit set on the Spaces page = %d", got)
	}
	n.heavyRuns = 0
	// A canceled wait gives up without taking a slot.
	n.Cfg.HeavyRuns = 1
	hold := n.acquireHeavy(context.Background(), nil, "验收")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	n.acquireHeavy(ctx, nil, "验收")()
	hold()
	if n.heavy != 0 {
		t.Fatalf("heavy count leaked: %d", n.heavy)
	}
}

func TestPhasesAddUp(t *testing.T) {
	p := newPhases()
	time.Sleep(5 * time.Millisecond)
	p.mark("setup")
	p.mark("checks")
	p.mark("setup")
	if len(p.order) != 2 || p.order[0] != "setup" || p.ms["setup"] < 5 {
		t.Fatalf("phases = %v %v", p.order, p.ms)
	}
	if s := p.String(); !strings.HasPrefix(s, "setup ") || !strings.Contains(s, "checks ") {
		t.Fatalf("String = %q", s)
	}
}
