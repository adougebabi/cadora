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

	"cadora/internal/store"
)

func logText(rep *reporter) string {
	rep.mu.Lock()
	defer rep.mu.Unlock()
	var b strings.Builder
	for _, e := range rep.buf {
		b.WriteString(e.Text + "\n")
	}
	return b.String()
}

// TestReworkReusesWorkDir: a rework dev run of the same task on the same space continues in the previous
// run's directory with uncommitted changes gone, on the latest task branch commit, and ignored files
// (dependencies, build output) kept. A busy or broken directory, another task or another space gets a new one.
func TestReworkReusesWorkDir(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("GIT_AUTHOR_NAME", "t")
	t.Setenv("GIT_AUTHOR_EMAIL", "t@t")
	t.Setenv("GIT_COMMITTER_NAME", "t")
	t.Setenv("GIT_COMMITTER_EMAIL", "t@t")
	sh := func(dir, script string) string {
		t.Helper()
		cmd := exec.Command("sh", "-c", script)
		cmd.Dir = dir
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", script, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	origin := filepath.Join(dir, "origin")
	os.MkdirAll(origin, 0o755)
	sh(origin, "git init -q -b main && printf 'node_modules\\ndist\\n' > .gitignore && echo a > f && git add . && git commit -qm a && git branch dev && git config receive.denyCurrentBranch ignore")

	newNode := func(name string) *Node {
		return &Node{Dir: filepath.Join(dir, name), Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}
	}
	n := newNode("data")
	ctx := context.Background()
	spec := func(run, task string) store.RunSpec {
		return store.RunSpec{RunID: run, TaskID: task, Kind: "dev", Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/" + task}}
	}
	prep := func(n *Node, s store.RunSpec) (string, string) {
		t.Helper()
		rep := newReporter(n, s.RunID, nil)
		n.mu.Lock()
		n.running[s.RunID] = func() {}
		n.mu.Unlock()
		defer func() {
			n.mu.Lock()
			delete(n.running, s.RunID)
			n.mu.Unlock()
			n.unclaim(s.RunID)
		}()
		work, _, err := n.prepare(ctx, s, rep, false)
		if err != nil {
			t.Fatalf("%s: %v", s.RunID, err)
		}
		return work, logText(rep)
	}

	first, log1 := prep(n, spec("R-1", "T-1"))
	if filepath.Base(first) != "R-1" || !strings.Contains(log1, "新建工作目录 R-1") {
		t.Fatalf("first run: %s\n%s", first, log1)
	}
	// R-1 installs dependencies, builds, commits and pushes, and leaves some changes uncommitted.
	sh(first, "mkdir -p node_modules/dep dist && echo dep > node_modules/dep/index.js && echo out > dist/app.js && "+
		"echo b > f && git commit -qam b && git push -q origin HEAD:refs/heads/cadora/T-1 && "+
		"echo dirty > f && echo junk > untracked.txt")
	// Someone else pushes to the task branch in between: the rework must start from there.
	sh(origin, "git checkout -q cadora/T-1 && echo c > g && git add g && git commit -qm c && git checkout -q main")
	tip := sh(origin, "git rev-parse cadora/T-1")

	second, log2 := prep(n, spec("R-3", "T-1"))
	if second != first {
		t.Fatalf("rework got %s, want %s", second, first)
	}
	if !strings.Contains(log2, "复用工作目录 R-1") || !strings.Contains(log2, "上次运行 R-1") {
		t.Fatalf("log does not say the directory was reused:\n%s", log2)
	}
	if got := sh(second, "git rev-parse HEAD"); got != tip {
		t.Fatalf("HEAD %s, want %s", got, tip)
	}
	if got := sh(second, "git symbolic-ref --short HEAD"); got != "cadora/T-1" {
		t.Fatalf("on %s", got)
	}
	if got := sh(second, "cat f; git status --porcelain"); got != "b" {
		t.Fatalf("uncommitted changes left: %q", got)
	}
	for _, kept := range []string{"node_modules/dep/index.js", "dist/app.js"} {
		if _, err := os.Stat(filepath.Join(second, kept)); err != nil {
			t.Fatalf("%s was not kept", kept)
		}
	}
	if r, ok := n.reusable("T-1", origin); !ok || r.lastRun() != "R-3" {
		t.Fatalf("reuse record = %+v", r)
	}
	if rec := readFile(t, n.reusePath()); !strings.Contains(rec, `"task": "T-1"`) || !strings.Contains(rec, `"R-3"`) {
		t.Fatalf("record:\n%s", rec)
	}

	// The directory is in use by a run going on now: it is neither reused nor cleaned.
	n.claim("R-1", "R-5")
	if n.cleanWork(ctx, cleanupItems("R-1")) != 0 {
		t.Fatal("cleaned a directory in use")
	}
	busy, logBusy := prep(n, spec("R-6", "T-1"))
	if filepath.Base(busy) != "R-6" || !strings.Contains(logBusy, "还有运行在用它") {
		t.Fatalf("busy dir: got %s\n%s", busy, logBusy)
	}
	n.unclaim("R-5")
	// R-6 now owns the task's record; R-1 is an old run's directory, and goes when asked.
	if n.cleanWork(ctx, cleanupItems("R-1")) != 1 {
		t.Fatal("old directory not cleaned")
	}

	// A broken directory falls back to a new one rather than failing the run.
	os.WriteFile(filepath.Join(busy, ".git"), []byte("gitdir: /nowhere\n"), 0o644)
	fresh, logFresh := prep(n, spec("R-7", "T-1"))
	if filepath.Base(fresh) != "R-7" || !strings.Contains(logFresh, "没法复用上次的工作目录 R-6") {
		t.Fatalf("broken dir: got %s\n%s", fresh, logFresh)
	}

	// Another task, or the same task on another space, starts in a new directory.
	if other, _ := prep(n, spec("R-8", "T-2")); filepath.Base(other) != "R-8" {
		t.Fatalf("other task got %s", other)
	}
	if elsewhere, _ := prep(newNode("other-space"), spec("R-9", "T-1")); filepath.Base(elsewhere) != "R-9" {
		t.Fatalf("other space got %s", elsewhere)
	}

	// Cleaning a directory drops its record.
	if n.cleanWork(ctx, cleanupItems("R-7")) != 1 {
		t.Fatal("R-7 not cleaned")
	}
	if _, ok := n.reusable("T-1", origin); ok {
		t.Fatal("record of a removed directory is still there")
	}
}
