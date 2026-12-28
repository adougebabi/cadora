package space

import (
	"context"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-797 C1
// cadora: T-797 C2
func TestT797RecipeTaskUsesTargetRulesAndRunsNewScript(t *testing.T) {
	f := newPrepareFixture(t)
	f.sh(f.origin, "git checkout -qb cadora/T-797")
	f.commit(map[string]string{
		flow.RecipePath:   "setup: ['exit 42']\nservices:\n  - name: preview\n    start: exit 43\n",
		"check-recipe.sh": "test -s .cadora/recipes/verify.yaml && echo ran-task-script\n",
	})
	f.sh(f.origin, "git checkout -q main")
	spec := store.RunSpec{
		RunID: "V-797", TaskID: "T-797", Kind: "verify",
		Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-797"},
		Checks: []model.Check{
			{ID: "c1", Run: "sh check-recipe.sh", Criteria: []string{"C1"}},
			{ID: "c2", Run: "sh check-recipe.sh && exit 17", Criteria: []string{"C2"}},
			{ID: "c3", HTTP: &model.HTTPCheck{URL: "/health"}, Criteria: []string{"C3"}},
		},
	}
	res := f.n.verify(context.Background(), spec, newReporter(f.n, spec.RunID, nil))
	if res.Outcome != "succeeded" || !res.NoRecipe || len(res.Checks) != 3 {
		t.Fatalf("expected three task checks under target branch rules: %+v", res)
	}
	if res.Checks[0].Status != "pass" || res.Checks[1].Status != "fail" || !strings.Contains(res.Checks[1].Output, "ran-task-script") {
		t.Fatalf("expected the submitted script to run in both checks: %+v", res.Checks)
	}
	if got := res.Checks[2]; got.Status != "fail" || !strings.Contains(got.Summary, "目标分支的验收配方没有预览服务") {
		t.Fatalf("expected the missing service to appear against the HTTP check: %+v", got)
	}
}
