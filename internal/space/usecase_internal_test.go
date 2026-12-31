package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/store"
)

const usecaseRecipe = "services:\n  - name: web\n    start: python3 -m http.server {{port}} --bind 127.0.0.1\n    health: /\n    timeout: 20\nchecks:\n  - id: page\n    http: { url: /, status: 200 }\n"

// usecaseVerify verifies a branch that adds page.txt, with the given script and optionally a bot that writes it.
func usecaseVerify(t *testing.T, spec *store.UsecaseSpec, bot string) store.RunResult {
	t.Helper()
	f := newPrepareFixture(t)
	f.commit(map[string]string{flow.RecipePath: usecaseRecipe})
	f.sh(f.origin, "git checkout -q -B cadora/T-1 main && echo hi > page.txt && git add -A && git commit -qm page && git checkout -q main")
	s := store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "verify", Usecase: spec, Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
	if bot != "" {
		s.Brief = "judge"
		s.Engine = store.EngineSpec{Key: "fake", MaxMinutes: 5, Custom: &engine.CustomDef{Key: "fake", Binary: "sh", Command: bot}}
	}
	return f.n.do(context.Background(), s, newReporter(f.n, "R-1", nil))
}

func usecaseResult(t *testing.T, res store.RunResult) flow.CheckResult {
	t.Helper()
	for _, c := range res.Checks {
		if c.ID == store.UsecaseCheckID {
			return c
		}
	}
	t.Fatalf("no use case result: %+v", res)
	return flow.CheckResult{}
}

func TestUsecaseScriptDecides(t *testing.T) {
	page := "curl -s -o \"$USECASE_TMP/out\" -w '%{http_code}' $BASE_URL_WEB/page.txt > code || exit 2\n[ \"$(cat code)\" = 200 ] || exit 1\n"
	for name, c := range map[string]struct {
		script, status, cause string
	}{
		"met":     {page, "pass", ""},
		"not met": {strings.Replace(page, "page.txt", "other.txt", 1), "fail", ""},
		"broken":  {"no-such-command", "error", flow.CauseEnv},
	} {
		t.Run(name, func(t *testing.T) {
			got := usecaseResult(t, usecaseVerify(t, &store.UsecaseSpec{Kind: "fix", Text: "x", Files: map[string]string{store.UsecaseEntry: c.script}}, ""))
			if got.Status != c.status || got.Cause != c.cause {
				t.Fatalf("%+v", got)
			}
		})
	}
}

// A script written after the feature has to fail without it.
func TestNewUsecaseMustNotPassOnTheOldCode(t *testing.T) {
	write := func(script string) string {
		return `mkdir -p "$` + investigationDirEnv + `/usecase" && printf '%s\n' '` + script + `' > "$` + investigationDirEnv + `/usecase/run.sh"`
	}
	for name, c := range map[string]struct{ bot, status string }{
		"shows the feature": {write(`curl -sf $BASE_URL_WEB/page.txt || exit 1`), "pass"},
		"shows nothing":     {write(`curl -sf $BASE_URL_WEB/ || exit 1`), "unverified"},
		"no script":         {"true", "unverified"},
	} {
		t.Run(name, func(t *testing.T) {
			res := usecaseVerify(t, &store.UsecaseSpec{Kind: "new", Text: "x"}, c.bot)
			if got := usecaseResult(t, res); got.Status != c.status || (res.Usecase != nil) != (c.status == "pass") {
				t.Fatalf("%+v / %+v", got, res.Usecase)
			}
		})
	}
}

func TestReadUsecaseLimits(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, store.UsecaseEntry), []byte("exit 0"), 0o644)
	if _, missing := readUsecase(dir); missing != "" {
		t.Fatal(missing)
	}
	os.Symlink("/etc/hostname", filepath.Join(dir, "link"))
	if _, missing := readUsecase(dir); missing == "" {
		t.Fatal("a link out of the directory was taken along")
	}
	os.Remove(filepath.Join(dir, "link"))
	os.WriteFile(filepath.Join(dir, "big"), make([]byte, store.UsecaseMaxBytes+1), 0o644)
	if _, missing := readUsecase(dir); missing == "" {
		t.Fatal("too much was taken along")
	}
}
