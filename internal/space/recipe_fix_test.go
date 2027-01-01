package space

import (
	"context"
	"os"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/store"
)

// A task that repairs the recipe used to be judged by the broken recipe on the target branch, and so could
// never land. Everything else is still judged by the target's recipe.
func TestRecipeFixIsNotBlockedByTheBrokenRecipe(t *testing.T) {
	const good = "services:\n  - name: web\n    start: python3 -m http.server {{port}} --bind 127.0.0.1\n    health: /\n    timeout: 20\nchecks:\n  - id: page\n    http: { url: /, status: 200 }\n"
	broken := strings.Replace(good, "python3 -m http.server {{port}} --bind 127.0.0.1", "echo no-database; exit 1", 1)
	const slow = "checks:\n  - id: page\n    run: sleep 30\n    timeout: 1\n"
	for name, c := range map[string]struct {
		target, branch string // recipes; "" = none
		status, own    string // the page check's status, and what OwnRecipe says
	}{
		"malformed on the target":      {"checks: [", good, "pass", "读不了"},
		"service does not start":       {broken, good, "pass", "起不来"},
		"the task leaves it broken":    {broken, broken + "# still\n", "", "起不来"},
		"the target's works":           {good, "checks:\n  - id: page\n    run: \"true\"\n", "pass", ""},
		"its check never finishes":     {slow, "checks:\n  - id: page\n    run: \"true\"\n", "pass", "跑不完"},
		"the task's does not either":   {slow, slow + "    paths: [\"*\"]\n", "fail", "跑不完"},
		"a slow check it leaves alone": {slow, slow + "# still\n", "fail", ""},
		"cannot loosen a failing one":  {strings.Replace(good, "status: 200", "status: 201", 1), strings.Replace(broken, "status: 200", "status: 200", 1), "baseline_fail", ""},
	} {
		t.Run(name, func(t *testing.T) {
			f := newPrepareFixture(t)
			if c.target != "" {
				f.commit(map[string]string{flow.RecipePath: c.target})
			}
			f.sh(f.origin, "git checkout -q -B cadora/T-1 main && mkdir -p .cadora/recipes")
			if err := os.WriteFile(f.origin+"/"+flow.RecipePath, []byte(c.branch), 0o644); err != nil {
				t.Fatal(err)
			}
			f.sh(f.origin, "git add -A && git commit -qm fix && git checkout -q main")
			res := f.n.do(context.Background(), store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "verify",
				Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}, newReporter(f.n, "R-1", nil))
			if res.Outcome != "succeeded" || (c.own == "") != (res.OwnRecipe == "") || !strings.Contains(res.OwnRecipe, c.own) {
				t.Fatalf("%s: own = %q, %+v", res.Outcome, res.OwnRecipe, res)
			}
			got := ""
			for _, k := range res.Checks {
				if k.ID == "page" {
					got = k.Status
				}
			}
			if got != c.status {
				t.Fatalf("page = %q, want %q: %+v", got, c.status, res.Checks)
			}
			if v := flow.Judge(nil, res.Checks, false); v.Passed != (c.status == "pass" || c.status == "baseline_fail") {
				t.Fatalf("verdict: %+v", v)
			}
		})
	}
}

// A task that breaks the recipe's format is told so, instead of breaking it for everybody.
func TestMalformedRecipeFailsItsTask(t *testing.T) {
	f := newPrepareFixture(t)
	f.sh(f.origin, "git checkout -q -B cadora/T-1 main && mkdir -p .cadora/recipes && echo 'checks: [' > "+flow.RecipePath+" && git add -A && git commit -qm bad && git checkout -q main")
	res := f.n.do(context.Background(), store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "verify",
		Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}, newReporter(f.n, "R-1", nil))
	if v := flow.Judge(nil, res.Checks, false); v.Passed || len(v.Env) != 0 || !strings.Contains(v.Report, "验收配方格式不对") {
		t.Fatalf("%+v", res)
	}
}
