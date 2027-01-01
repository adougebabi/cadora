package space

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"cadora/internal/flow"
)

// What exactly failed in a check, so the baseline can compare item by item. A check that fails on the target
// branch too used to be waved through as a whole: with one test already broken there, a compile error or a
// test this change broke passed unnoticed (2026-12-31).

var (
	ansiCode   = regexp.MustCompile(`\x1b\[[0-9;]*m`)
	goTestFail = regexp.MustCompile(`^\s*--- FAIL: (\S+)`)
	goPkgFail  = regexp.MustCompile(`^FAIL\s+(\S+)(\s+\[[^\]]+\])?`)
	// "a/b.go:12:3: msg" (go vet, go build) and "a/b.ts(12,3): error TS1: msg" (tsc).
	sourceError = regexp.MustCompile(`^(?:vet: )?([\w@./\\-]+\.\w+)(?::\d+(?::\d+)?|\(\d+,\d+\)): (.+)$`)
)

// maxFailureItems bounds what one check may list; past it the list is not complete and proves nothing.
const maxFailureItems = 500

// failureItems collects the failed items from a check's output, line by line. Line numbers are left out:
// they move when a change adds lines above an old error.
type failureItems struct {
	items []string
	tests []string // Go tests that failed in the package whose FAIL line has not come yet
	over  bool
}

func (f *failureItems) add(item string) {
	if len(f.items) >= maxFailureItems {
		f.over = true
		return
	}
	f.items = append(f.items, item)
}

func (f *failureItems) line(l string) {
	l = strings.TrimRight(ansiCode.ReplaceAllString(l, ""), "\r ")
	if m := goTestFail.FindStringSubmatch(l); m != nil {
		f.tests = append(f.tests, m[1])
	} else if m := goPkgFail.FindStringSubmatch(l); m != nil {
		for _, t := range f.tests {
			f.add(m[1] + " " + t)
		}
		f.tests = nil
		f.add(m[1] + m[2])
	} else if m := sourceError.FindStringSubmatch(l); m != nil && !strings.HasPrefix(m[2], "warning ") {
		// A linter prints its warnings the same way (oxlint, tsc); they are not what failed the check.
		// A test's own log ("    x_test.go:12: got 3") is indented and does not match; its test is listed.
		f.add(strings.TrimPrefix(m[1], "./") + ": " + m[2])
	}
}

// list is the failed items; nil when the output names none, or too many to list.
func (f *failureItems) list() []string {
	for _, t := range f.tests {
		f.add(t)
	}
	f.tests = nil
	if f.over {
		return nil
	}
	return f.items
}

// newFailures are the items of after that before does not have. The same item twice counts twice.
func newFailures(after, before []string) []string {
	had := map[string]int{}
	for _, b := range before {
		had[b]++
	}
	var out []string
	for _, a := range after {
		if had[a] > 0 {
			had[a]--
			continue
		}
		out = append(out, a)
	}
	return out
}

// baselineRun is how a check went on the target branch. Only a run that finished is one: a check that timed
// out or could not start there says nothing about what was broken before.
type baselineRun struct {
	Pass  bool     `json:"pass,omitempty"`
	Items []string `json:"items,omitempty"`
	// Summary is what the check said about itself there, first line only.
	Summary string `json:"summary,omitempty"`
}

func (b baselineRun) encode() string {
	raw, _ := json.Marshal(b)
	return string(raw)
}

func decodeBaseline(s string) (b baselineRun, ok bool) {
	return b, json.Unmarshal([]byte(s), &b) == nil
}

// compareBaseline decides whose failure a failed check is, given how it went on the target branch.
// waived: everything that failed was failing there already. note: what to tell about a failure that stays.
func compareBaseline(items []string, timedOut bool, base baselineRun) (waived bool, note string) {
	switch {
	case base.Pass:
		return false, ""
	case timedOut:
		return false, "这次没跑完，不能和目标分支比较"
	case len(items) == 0 || len(base.Items) == 0:
		// The output does not say which items failed: only the check as a whole can be compared.
		return true, ""
	}
	fresh := newFailures(items, base.Items)
	if len(fresh) == 0 {
		return true, ""
	}
	shown := fresh
	more := ""
	if len(shown) > 10 {
		shown, more = shown[:10], fmt.Sprintf(" 等 %d 项", len(fresh))
	}
	return false, "目标分支上本来就有失败，但这些是这次新出现的：" + strings.Join(shown, "；") + more
}

// besideBaseline adds how the check went on the target branch to a failed result. The result's own summary
// stays first: what this run found (which groups timed out, after how long) is what the failure is about.
func besideBaseline(res flow.CheckResult, base baselineRun) flow.CheckResult {
	waived, note := compareBaseline(res.Items, res.TimedOut, base)
	there := "通过"
	if !base.Pass {
		there = "也没通过"
		if len(base.Items) > 0 {
			there += fmt.Sprintf("（%d 项失败）", len(base.Items))
		}
	}
	switch {
	case waived:
		res.Status = "baseline_fail"
		note = "这次没有新的失败"
	case note == "":
		note = "这次的失败都是新出现的"
	}
	res.Summary = strings.TrimSpace(res.Summary + "\n和目标分支比较：目标分支上" + there + "；" + note)
	if base.Summary != "" {
		res.Output += "\n目标分支上这项检查的结论：" + base.Summary
	}
	return res
}
