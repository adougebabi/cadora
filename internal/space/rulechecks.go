package space

import (
	"context"
	"path"
	"strings"
	"testing/fstest"

	"cadora/internal/knowledge"
	"cadora/internal/model"
)

// Rule checks. A rule (.cadora/rules/*.md) names the check that verifies its assertion. Verification runs
// that check whenever the task changed a file under the rule's paths (a rule without paths: every task),
// next to the recipe's checks, so it is judged like them: a failure fails the task, and a check that also
// fails on the target branch is marked baseline_fail instead of being blamed on the task. Without this a
// rule's check ran only if someone had also put it into the recipe or CI.
//
// The rules are read from the target branch, not the task branch: a task cannot loosen or drop the rule
// it is being checked against.

// ruleCheckPrefix starts the id of a check that comes from a rule; the rest is the rule's file name.
const ruleCheckPrefix = "rule-"

// ruleChecks returns the checks of the rules on the target branch that this change touches, leaving out
// those whose script the recipe already runs.
func ruleChecks(ctx context.Context, work, target string, recipe []model.Check) []model.Check {
	ref := "origin/" + target
	fsys := fstest.MapFS{}
	for _, p := range strings.Split(gitOr(ctx, work, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", ref, "--", knowledge.RulesDir), "\n") {
		if p = strings.TrimSpace(p); strings.HasSuffix(p, ".md") {
			fsys[p] = &fstest.MapFile{Data: []byte(gitOr(ctx, work, "show", ref+":"+p))}
		}
	}
	if len(fsys) == 0 {
		return nil
	}
	base, err := knowledge.LoadFS(fsys)
	if err != nil {
		return nil
	}
	var changed []string
	for _, f := range strings.Split(gitOr(ctx, work, "-c", "core.quotepath=false", "diff", "--name-only", ref+"...HEAD"), "\n") {
		if f = strings.TrimSpace(f); f != "" {
			changed = append(changed, f)
		}
	}
	return selectRuleChecks(base.Docs, changed, target, recipe)
}

// selectRuleChecks is ruleChecks once the rules and the changed files are known.
func selectRuleChecks(docs []knowledge.Doc, changed []string, target string, recipe []model.Check) []model.Check {
	if len(changed) == 0 {
		return nil
	}
	var out []model.Check
	seen := map[string]bool{}
	for _, d := range docs {
		check := strings.TrimSpace(d.Check)
		if !d.IsRule() || !d.Effective() || check == "" || check == knowledge.CheckTodo {
			continue
		}
		if len(d.Paths) > 0 && !knowledge.Overlaps(d.Paths, changed) {
			continue
		}
		run := ruleCheckCommand(check, target)
		if seen[run] || recipeRuns(recipe, check) {
			continue
		}
		seen[run] = true
		out = append(out, model.Check{ID: ruleCheckPrefix + strings.TrimSuffix(path.Base(d.Path), ".md"), Run: run})
	}
	return out
}

// ruleCheckCommand turns a rule's check into a shell command run at the repository root. A bare script
// path is run with the interpreter its extension implies; anything with a space is a command as written.
// {target} stands for the target branch (origin/<target>), for checks that compare against it.
func ruleCheckCommand(check, target string) string {
	c := strings.ReplaceAll(strings.TrimSpace(check), "{target}", shellQuote("origin/"+target))
	if strings.ContainsAny(c, " \t") {
		return c
	}
	switch path.Ext(c) {
	case ".sh":
		return "sh " + shellQuote(c)
	case ".mjs", ".js", ".cjs":
		return "node " + shellQuote(c)
	case ".py":
		return "python3 " + shellQuote(c)
	}
	return c
}

// recipeRuns reports whether a recipe check already runs the script a rule names (its first path-like
// word), so the same check does not run twice.
func recipeRuns(recipe []model.Check, check string) bool {
	script := ""
	for _, w := range strings.Fields(check) {
		if strings.Contains(w, "/") || strings.Contains(w, ".") {
			script = strings.Trim(w, `'"`)
			break
		}
	}
	if script == "" {
		return false
	}
	for _, c := range recipe {
		if strings.Contains(c.Run, script) {
			return true
		}
	}
	return false
}
