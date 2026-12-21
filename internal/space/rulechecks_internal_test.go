package space

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/knowledge"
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
		if got := ruleCheckCommand(check, "dev", "", nil); got != want {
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
	got := ruleChecks(context.Background(), work, "dev", recipe, nil, "")
	var ids []string
	for _, c := range got {
		ids = append(ids, c.ID+"="+c.Run)
	}
	if strings.Join(ids, ",") != "rule-web-overflow=sh 'scripts/overflow.sh'" {
		t.Fatalf("rule checks = %v", ids)
	}
	if none := ruleChecks(context.Background(), work, "no-such-branch", recipe, nil, ""); len(none) != 0 {
		t.Fatalf("no target, no rules: %v", none)
	}
}

// A project with no rules of its own gets the sql-migrations pack: changing a published migration runs
// the pack's script (written out next to the space's work), and it fails; a project rule of the same name
// replaces the pack's.
func TestPackRuleCheckRuns(t *testing.T) {
	dir := t.TempDir()
	git := func(wd string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = wd
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	origin, work := filepath.Join(dir, "origin.git"), filepath.Join(dir, "work")
	git(dir, "init", "-q", "--bare", "-b", "main", origin)
	git(dir, "clone", "-q", origin, work)
	os.MkdirAll(filepath.Join(work, "db/migrations"), 0o755)
	os.WriteFile(filepath.Join(work, "db/migrations/001_init.sql"), []byte("CREATE TABLE a(x int);\n"), 0o644)
	git(work, "add", "-A")
	git(work, "commit", "-q", "-m", "init")
	git(work, "push", "-q", "origin", "main")
	git(work, "checkout", "-q", "-b", "task")
	os.WriteFile(filepath.Join(work, "db/migrations/001_init.sql"), []byte("CREATE TABLE a(x int, y int);\n"), 0o644)
	git(work, "commit", "-q", "-am", "edit a published migration")

	packs := knowledge.DetectPacks([]string{"db/migrations/001_init.sql", "README.md"})
	if len(packs) != 1 || packs[0].Name != "sql-migrations" || strings.Join(packs[0].Paths, ",") != "db/migrations/*" {
		t.Fatalf("detected = %+v", packs)
	}
	root := filepath.Join(dir, "packs")
	checks := ruleChecks(context.Background(), work, "main", nil, packs, root)
	if len(checks) != 1 || checks[0].ID != "rule-sql-migrations-db-migration-append-only" {
		t.Fatalf("checks = %+v", checks)
	}
	cmd := exec.Command("sh", "-c", checks[0].Run)
	cmd.Dir = work
	out, err := cmd.CombinedOutput()
	if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 1 || !strings.Contains(string(out), "001_init.sql") {
		t.Fatalf("editing a published migration must fail the check (exit 1, naming the file): %v\n%s\n%s", err, checks[0].Run, out)
	}

	// The project writes its own rule with that name: the pack's no longer runs.
	git(work, "checkout", "-q", "main")
	os.MkdirAll(filepath.Join(work, ".cadora/rules"), 0o755)
	os.WriteFile(filepath.Join(work, ".cadora/rules/db-migration-append-only.md"), []byte("---\ndomain: db/migration\nroles: [dev]\nassert: 迁移只新增\njudgment: 人工看\n---\n# 迁移\n\n只新增。\n"), 0o644)
	git(work, "add", "-A")
	git(work, "commit", "-q", "-m", "own rule")
	git(work, "push", "-q", "origin", "main")
	git(work, "checkout", "-q", "task")
	git(work, "fetch", "-q", "origin")
	if checks := ruleChecks(context.Background(), work, "main", nil, packs, root); len(checks) != 0 {
		t.Fatalf("the project's own rule replaces the pack's: %+v", checks)
	}
}
