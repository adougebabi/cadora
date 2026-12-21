package space

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/model"
)

func TestRuleCheckCommand(t *testing.T) {
	for check, want := range map[string]string{
		"web/scripts/check-ui-tokens.mjs":         "node 'web/scripts/check-ui-tokens.mjs'",
		"scripts/check.sh":                        "sh 'scripts/check.sh'",
		"tools/lint.py":                           "python3 'tools/lint.py'",
		"sh scripts/check-migrations.sh {target}": "sh scripts/check-migrations.sh 'origin/dev'",
		"./bin/check":                             "./bin/check",
	} {
		if got := ruleCheckCommand(check, "dev"); got != want {
			t.Errorf("%s: %q, want %q", check, got, want)
		}
	}
}

// On a real repository: the rules come from the target branch, only rules whose paths the change touches
// run, todo and judgment rules never do, and a script the recipe already runs is not run twice.
func TestRuleChecksFromTargetBranch(t *testing.T) {
	dir := t.TempDir()
	run := func(wd string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = wd
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	write := func(wd, p, body string) {
		t.Helper()
		full := filepath.Join(wd, filepath.FromSlash(p))
		os.MkdirAll(filepath.Dir(full), 0o755)
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	origin, work := filepath.Join(dir, "origin.git"), filepath.Join(dir, "work")
	run(dir, "init", "-q", "--bare", "-b", "dev", origin)
	run(dir, "clone", "-q", origin, work)
	rule := func(name, paths, check string) {
		write(work, ".cadora/rules/"+name+".md", "---\nroles: [dev]\ndomain: web/layout\npaths: "+paths+"\nassert: 断言\n"+check+"\n---\n# "+name+"\n\n做法。\n")
	}
	rule("web-tokens", `["web/src/"]`, `check: "web/scripts/check-ui-tokens.mjs"`)
	rule("web-overflow", `["web/src/"]`, `check: "scripts/overflow.sh"`)
	rule("web-todo", `["web/src/"]`, "check: todo")
	rule("web-judged", `["web/src/"]`, "judgment: 看图")
	rule("db", `["internal/store/schema_v*"]`, `check: "sh scripts/check-migrations.sh {target}"`)
	write(work, "README.md", "x\n")
	run(work, "add", "-A")
	run(work, "commit", "-q", "-m", "rules")
	run(work, "push", "-q", "origin", "dev")

	// The task branch touches web/src and tries to drop its overflow rule: the target's copy still counts.
	run(work, "checkout", "-q", "-b", "task")
	write(work, "web/src/app.tsx", "export {}\n")
	os.Remove(filepath.Join(work, ".cadora/rules/web-overflow.md"))
	run(work, "add", "-A")
	run(work, "commit", "-q", "-m", "change")

	recipe := []model.Check{{ID: "ui-tokens", Run: "node web/scripts/check-ui-tokens.mjs"}}
	got := ruleChecks(context.Background(), work, "dev", recipe)
	var ids []string
	for _, c := range got {
		ids = append(ids, c.ID+"="+c.Run)
	}
	if strings.Join(ids, ",") != "rule-web-overflow=sh 'scripts/overflow.sh'" {
		t.Fatalf("rule checks = %v", ids)
	}
	if none := ruleChecks(context.Background(), work, "no-such-branch", recipe); len(none) != 0 {
		t.Fatalf("no target, no rules: %v", none)
	}
}
