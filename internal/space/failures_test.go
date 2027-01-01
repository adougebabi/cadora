package space

import (
	"context"
	"slices"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/store"
)

func itemsOf(out string) []string {
	var f failureItems
	for _, l := range strings.Split(out, "\n") {
		f.line(l)
	}
	return f.list()
}

func TestFailureItems(t *testing.T) {
	for name, c := range map[string]struct {
		out  string
		want []string
	}{
		"go test": {"ok  \tcadora/a\t0.1s\n--- FAIL: TestX (0.00s)\n    --- FAIL: TestX/sub (0.00s)\n        x_test.go:12: got 3\nFAIL\nFAIL\tcadora/b\t0.31s\nFAIL",
			[]string{"cadora/b TestX", "cadora/b TestX/sub", "cadora/b"}},
		"go build": {"# cadora/b\ninternal/b/b.go:12:3: undefined: foo\nFAIL\tcadora/b [build failed]", []string{"internal/b/b.go: undefined: foo", "cadora/b [build failed]"}},
		"go vet":   {"vet: ./b.go:9:2: undefined: foo", []string{"b.go: undefined: foo"}},
		"tsc":      {"\x1b[0msrc/a.tsx(4,7): error TS2322: no", []string{"src/a.tsx: error TS2322: no"}},
		"unnamed":  {"something went wrong", nil},
	} {
		if got := itemsOf(c.out); !slices.Equal(got, c.want) {
			t.Errorf("%s: %q", name, got)
		}
	}
	if itemsOf(strings.Repeat("a.go:1:1: x\n", maxFailureItems+1)) != nil {
		t.Error("an incomplete list was used")
	}
}

func TestCompareBaseline(t *testing.T) {
	old := itemsOf("a.go:3:1: undefined: x")
	for name, c := range map[string]struct {
		items    []string
		timedOut bool
		base     baselineRun
		waived   bool
		note     string
	}{
		"passes there":            {old, false, baselineRun{Pass: true}, false, ""},
		"same error, moved":       {itemsOf("a.go:30:1: undefined: x"), false, baselineRun{Items: old}, true, ""},
		"new one next to the old": {itemsOf("a.go:3:1: undefined: x\nb.go:1:1: undefined: y"), false, baselineRun{Items: old}, false, "b.go: undefined: y"},
		"same error once more":    {itemsOf("a.go:3:1: undefined: x\na.go:9:1: undefined: x"), false, baselineRun{Items: old}, false, "a.go: undefined: x"},
		"did not finish":          {old, true, baselineRun{Items: old}, false, "没跑完"},
		"no items named":          {nil, false, baselineRun{}, true, ""},
	} {
		waived, note := compareBaseline(c.items, c.timedOut, c.base)
		if waived != c.waived || (note == "") != (c.note == "") || !strings.Contains(note, c.note) {
			t.Errorf("%s: %v %q", name, waived, note)
		}
	}
}

// A whole verification on a target branch that is already broken in one place: the old failure is not the
// task's, a new one next to it is, and a check that never finishes on the target waives nothing.
func TestVerifyBlamesOnlyNewFailures(t *testing.T) {
	f := newPrepareFixture(t)
	f.commit(map[string]string{
		".cadora/recipes/verify.yaml": "checks:\n  - id: build\n    run: cat errors.txt; test ! -s errors.txt\n  - id: slow\n    run: test ! -f slow || sleep 30\n    timeout: 1\n",
		"errors.txt":                  "old.go:3:1: undefined: old\n",
		"slow":                        "",
	})
	verify := func(id, change string) map[string]flow.CheckResult {
		t.Helper()
		f.sh(f.origin, "git checkout -q -B cadora/"+id+" main && "+change+" && git add -A && git commit -qm "+id+" && git checkout -q main")
		res := f.n.do(context.Background(), store.RunSpec{RunID: "R-" + id, TaskID: id, Kind: "verify",
			Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/" + id}}, newReporter(f.n, "R-"+id, nil))
		out := map[string]flow.CheckResult{}
		for _, c := range res.Checks {
			out[c.ID] = c
		}
		if len(out) != 2 {
			t.Fatalf("%s: %+v", id, res)
		}
		return out
	}
	// Twice: the second time from the baseline cache.
	for _, id := range []string{"T-1", "T-2"} {
		if c := verify(id, "echo "+id+" > other && printf '\\nold.go:9:1: undefined: old\\n' > errors.txt && rm slow"); c["build"].Status != "baseline_fail" || c["slow"].Status != "pass" {
			t.Fatalf("an old failure was blamed on the task: %+v", c)
		}
	}
	c := verify("T-3", "echo 'new.go:1:1: undefined: new' >> errors.txt")
	if c["build"].Status != "fail" || !strings.Contains(c["build"].Summary, "new.go: undefined: new") || strings.Contains(c["build"].Summary, "old.go") {
		t.Fatalf("a new compile error got through: %+v", c["build"])
	}
	if c["slow"].Status != "fail" || flow.FailureCause(c["slow"]) != flow.CauseEnv {
		t.Fatalf("a check that finished nowhere was waived: %+v", c["slow"])
	}
}

func TestFailureItemsLeaveOutLintWarnings(t *testing.T) {
	var f failureItems
	for _, l := range []string{
		"src/a.tsx:17:17: warning react(only-export-components): Fast refresh only works when…",
		"src/a.tsx:9:3: error eslint(no-debugger): `debugger` statement is not allowed",
	} {
		f.line(l)
	}
	if got := f.list(); len(got) != 1 || got[0] != "src/a.tsx: error eslint(no-debugger): `debugger` statement is not allowed" {
		t.Fatalf("items = %q", got)
	}
}
