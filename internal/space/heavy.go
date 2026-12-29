package space

import (
	"context"
	"fmt"
	"path"
	"runtime"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// Heavy work (2026-12-21: four slots on one space saturated its disk): every verification installs
// dependencies, builds the app, starts services and runs the whole test suite, and with N slots N of them
// ran at once on top of the dev agents' own builds. Two things keep that in bounds:
//   - heavy steps (a verification's setup, services and checks; the rerun before a merge; a code-mode
//     design's preview build) take a heavy slot, at most heavyLimit at once; the rest wait their turn;
//   - a recipe check with paths runs only when the change touches one of them (a CSS change does not run
//     the Go test suite).

// heavyLimit is how many heavy steps may run at once: what the Spaces page set, else Config.HeavyRuns, else
// half the slots, and no more than one per two CPUs (at least one). 2026-12-28: browser checks from three
// verifications at once filled a 4-core space, so they all timed out together.
func (n *Node) heavyLimit() int {
	n.mu.Lock()
	slots, set := n.slots, n.heavyRuns
	n.mu.Unlock()
	if set > 0 {
		return set // set on the Spaces page
	}
	if n.Cfg != nil && n.Cfg.HeavyRuns > 0 {
		return n.Cfg.HeavyRuns
	}
	if slots == 0 && n.Cfg != nil {
		slots = n.Cfg.Slots
	}
	return max(1, min((slots+1)/2, numCPU()/2))
}

// numCPU is the machine's CPU count (a variable for tests).
var numCPU = runtime.NumCPU

// heavyPoll is how often a waiting heavy step looks again.
var heavyPoll = 2 * time.Second

// acquireHeavy waits for a heavy slot (or ctx) and returns its release. Heavy steps never nest.
func (n *Node) acquireHeavy(ctx context.Context, rep *reporter, what string) func() {
	if n == nil {
		return func() {}
	}
	told := false
	for {
		limit := n.heavyLimit()
		n.mu.Lock()
		if n.heavy < limit {
			n.heavy++
			n.mu.Unlock()
			released := false
			return func() {
				n.mu.Lock()
				if !released {
					released = true
					n.heavy--
				}
				n.mu.Unlock()
			}
		}
		n.mu.Unlock()
		if !told && rep != nil {
			told = true
			rep.activity(fmt.Sprintf("等其他构建跑完再%s（这台机器同时最多 %d 个）", what, limit))
		}
		select {
		case <-ctx.Done():
			return func() {}
		case <-time.After(heavyPoll):
		}
	}
}

// pathMatches: a pattern ending in "/" is a directory prefix; one with a wildcard matches the whole path
// or, written as "**/x" or without a "/", the file name; anything else is the file itself or a directory.
func pathMatches(pattern, file string) bool {
	pattern = strings.TrimPrefix(strings.TrimSpace(pattern), "./")
	switch {
	case pattern == "":
		return false
	case strings.HasSuffix(pattern, "/"):
		return strings.HasPrefix(file, pattern)
	case strings.ContainsAny(pattern, "*?["):
		if ok, _ := path.Match(pattern, file); ok {
			return true
		}
		name := strings.TrimPrefix(pattern, "**/")
		if !strings.Contains(name, "/") {
			ok, _ := path.Match(name, path.Base(file))
			return ok
		}
		return false
	default:
		return file == pattern || strings.HasPrefix(file, pattern+"/")
	}
}

// touches reports whether any changed file matches one of the paths.
func touches(paths, changed []string) bool {
	for _, f := range changed {
		for _, p := range paths {
			if pathMatches(p, f) {
				return true
			}
		}
	}
	return false
}

// skipUntouched splits recipe checks into those to run and a skip result for those whose paths the change
// does not touch. changed nil (unknown) runs everything.
func skipUntouched(checks []model.Check, changed []string) (run []model.Check, skipped []flow.CheckResult) {
	for _, c := range checks {
		if len(c.Paths) == 0 || changed == nil || touches(c.Paths, changed) {
			run = append(run, c)
			continue
		}
		skipped = append(skipped, flow.CheckResult{ID: c.ID, Status: "skip", Criteria: c.Criteria,
			Summary: "这次改动没碰到 " + strings.Join(c.Paths, "、") + "，跳过"})
	}
	return run, skipped
}

// phases times the steps of a verification (5c): each mark closes the phase that started at the previous one.
type phases struct {
	last  time.Time
	order []string
	ms    map[string]int64
}

func newPhases() *phases { return &phases{last: time.Now(), ms: map[string]int64{}} }

func (p *phases) mark(name string) {
	now := time.Now()
	if _, seen := p.ms[name]; !seen {
		p.order = append(p.order, name)
	}
	p.ms[name] += now.Sub(p.last).Milliseconds()
	p.last = now
}

func (p *phases) String() string {
	parts := make([]string, 0, len(p.order))
	for _, n := range p.order {
		parts = append(parts, fmt.Sprintf("%s %.1fs", n, float64(p.ms[n])/1000))
	}
	return strings.Join(parts, "、")
}
