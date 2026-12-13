package space

import (
	"context"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// prepareFixture is an origin repository plus a space node that runs dev runs against it.
type prepareFixture struct {
	t      *testing.T
	origin string
	n      *Node
	// engine: the fake engine's shell command; empty runs the default one, which changes a file.
	engine string
}

func newPrepareFixture(t *testing.T) *prepareFixture {
	dir := t.TempDir()
	t.Setenv("GIT_AUTHOR_NAME", "t")
	t.Setenv("GIT_AUTHOR_EMAIL", "t@t")
	t.Setenv("GIT_COMMITTER_NAME", "t")
	t.Setenv("GIT_COMMITTER_EMAIL", "t@t")
	f := &prepareFixture{t: t, origin: filepath.Join(dir, "origin"),
		n: &Node{Dir: filepath.Join(dir, "data"), Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}}
	os.MkdirAll(f.origin, 0o755)
	f.sh(f.origin, "git init -q -b main && printf 'node_modules\\nprep.log\\n' > .gitignore && echo a > f && git add . && git commit -qm a && git branch dev && git config receive.denyCurrentBranch ignore")
	return f
}

func (f *prepareFixture) sh(dir, script string) string {
	f.t.Helper()
	cmd := exec.Command("sh", "-c", script)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		f.t.Fatalf("%s: %v\n%s", script, err, out)
	}
	return strings.TrimSpace(string(out))
}

// commit writes files on main of the origin and commits them.
func (f *prepareFixture) commit(files map[string]string) {
	f.t.Helper()
	for name, body := range files {
		p := filepath.Join(f.origin, name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			f.t.Fatal(err)
		}
	}
	f.sh(f.origin, "git add -A && git commit -qm change && git branch -f dev main")
}

// run does a whole dev run of task T-1 with an engine that prints a line and changes a file (so the
// completion check passes); it returns the result and the run log.
func (f *prepareFixture) run(id string) (store.RunResult, string, string) {
	f.t.Helper()
	spec := store.RunSpec{RunID: id, TaskID: "T-1", Kind: "dev", Brief: "do it",
		Repo:   store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"},
		Engine: store.EngineSpec{Key: "fake", MaxMinutes: 5, Custom: &engine.CustomDef{Key: "fake", Binary: "sh", Command: firstNonEmptyStr(f.engine, "echo ENGINE-OUTPUT; ls node_modules 2>/dev/null | head -1; date +%s%N >> engine-out.txt")}}}
	rep := newReporter(f.n, id, nil)
	f.n.mu.Lock()
	f.n.running[id] = func() {}
	f.n.mu.Unlock()
	defer func() {
		f.n.mu.Lock()
		delete(f.n.running, id)
		f.n.mu.Unlock()
		f.n.unclaim(id)
	}()
	res := f.n.do(context.Background(), spec, rep)
	rec, _ := f.n.reusable("T-1", f.origin)
	return res, logText(rep), f.n.workPath(rec.Dir)
}

func TestPrepareSteps(t *testing.T) {
	f := newPrepareFixture(t)

	// No prepare.yaml: nothing changes.
	res, out, _ := f.run("R-1")
	if res.Outcome != "succeeded" || strings.Contains(out, "准备步骤") {
		t.Fatalf("without prepare.yaml: %+v\n%s", res, out)
	}

	// Advance the task history without discarding the previous run's commits.
	f.sh(f.origin, "git merge -q --ff-only cadora/T-1")
	// C1: steps run in order in the working directory, before the engine, with the declared env.
	f.commit(map[string]string{
		".cadora/recipes/prepare.yaml": "setup:\n  - echo one-$GREETING >> prep.log\n  - echo two-$CI >> prep.log && pwd\nenv: { GREETING: hi }\n",
		"package-lock.json":            "{}\n",
	})
	f.sh(f.origin, "git branch -f cadora/T-1 main")
	res, out, work := f.run("R-2")
	if res.Outcome != "succeeded" {
		t.Fatalf("R-2: %+v\n%s", res, out)
	}
	if got := f.sh(work, "cat prep.log"); got != "one-hi\ntwo-1" {
		t.Fatalf("prep.log = %q", got)
	}
	first, second, engineAt := strings.Index(out, "$ echo one"), strings.Index(out, "$ echo two"), strings.Index(out, "ENGINE-OUTPUT")
	if first < 0 || second < first || engineAt < second || !strings.Contains(out, "GREETING=hi") || !strings.Contains(out, work) {
		t.Fatalf("order or log wrong:\n%s", out)
	}

	// C3: a rework run reusing the directory with nothing changed skips them …
	res, out, work2 := f.run("R-3")
	if work2 != work || res.Outcome != "succeeded" || !strings.Contains(out, "跳过准备步骤") {
		t.Fatalf("R-3 (%s): %+v\n%s", work2, res, out)
	}
	if got := f.sh(work, "cat prep.log"); got != "one-hi\ntwo-1" {
		t.Fatalf("steps ran again: %q", got)
	}
	// … and runs them again once a lock file changed (also in a subdirectory).
	f.sh(f.origin, "git merge -q --ff-only cadora/T-1")
	f.commit(map[string]string{"web/pnpm-lock.yaml": "lockfileVersion: 9\n"})
	f.sh(f.origin, "git branch -f cadora/T-1 main")
	res, out, _ = f.run("R-4")
	if res.Outcome != "succeeded" || strings.Contains(out, "跳过准备步骤") || !strings.Contains(out, "重新执行准备步骤") {
		t.Fatalf("R-4: %+v\n%s", res, out)
	}
	if got := f.sh(work, "cat prep.log"); got != "one-hi\ntwo-1\none-hi\ntwo-1" {
		t.Fatalf("steps did not run again: %q", got)
	}

	// C2: a failing step fails the run with the command and why; the engine never starts and the next
	// run tries again even though nothing changed.
	f.sh(f.origin, "git merge -q --ff-only cadora/T-1")
	f.commit(map[string]string{".cadora/recipes/prepare.yaml": "setup:\n  - echo ok\n  - echo 'npm ERR! missing lock' >&2; exit 3\n  - echo never\n"})
	f.sh(f.origin, "git branch -f cadora/T-1 main")
	for _, id := range []string{"R-5", "R-6"} {
		res, out, _ = f.run(id)
		if res.Outcome != "failed" || !strings.Contains(res.Summary, "准备步骤 2/3 失败") || !strings.Contains(res.Summary, "exit 3") ||
			!strings.Contains(res.Summary, "退出码 3") || !strings.Contains(res.Summary, "npm ERR! missing lock") {
			t.Fatalf("%s: %+v\n%s", id, res, out)
		}
		if strings.Contains(out, "ENGINE-OUTPUT") || strings.Contains(out, "$ echo never") {
			t.Fatalf("%s went on after the failed step:\n%s", id, out)
		}
	}

	// A step is stopped at the per-step limit.
	f.commit(map[string]string{".cadora/recipes/prepare.yaml": "timeout: 1\nsetup: [\"sleep 30\"]\n"})
	f.sh(f.origin, "git branch -f cadora/T-1 main")
	res, out, _ = f.run("R-7")
	if res.Outcome != "failed" || !strings.Contains(res.Summary, "sleep 30") || !strings.Contains(res.Summary, "超过 1s 没跑完") {
		t.Fatalf("R-7: %+v\n%s", res, out)
	}

	// A broken file fails the run instead of being ignored.
	f.commit(map[string]string{".cadora/recipes/prepare.yaml": "setup: [unclosed\n"})
	f.sh(f.origin, "git branch -f cadora/T-1 main")
	if res, out, _ = f.run("R-8"); res.Outcome != "failed" || !strings.Contains(res.Summary, "格式不对") {
		t.Fatalf("R-8: %+v\n%s", res, out)
	}
}

// C4: with npm ci configured, the install command shows in the dev run log before the engine's output.
func TestPrepareNpmCI(t *testing.T) {
	if _, err := exec.LookPath("npm"); err != nil {
		t.Skip("npm not installed")
	}
	f := newPrepareFixture(t)
	f.commit(map[string]string{
		".cadora/recipes/prepare.yaml": "setup:\n  - npm ci --no-audit --no-fund\n",
		"package.json":                 `{"name":"p","version":"1.0.0","private":true}` + "\n",
		"package-lock.json":            `{"name":"p","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"p","version":"1.0.0"}}}` + "\n",
	})
	res, out, _ := f.run("R-1")
	if res.Outcome != "succeeded" {
		t.Fatalf("%+v\n%s", res, out)
	}
	install, engineAt := strings.Index(out, "$ npm ci"), strings.Index(out, "ENGINE-OUTPUT")
	if install < 0 || engineAt < install {
		t.Fatalf("npm ci did not come before the engine:\n%s", out)
	}
	t.Logf("run log:\n%s", out)
}
