package space

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/store"
)

// A rework run must get the task branch even when the kept worktree of the run before it cannot simply
// check out a detached HEAD (an unresolved merge was left there), which used to fail with
// "cannot force update the branch ... used by worktree at ...".
func TestPrepareTakesBranchFromStuckWorktree(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("GIT_AUTHOR_NAME", "t")
	t.Setenv("GIT_AUTHOR_EMAIL", "t@t")
	t.Setenv("GIT_COMMITTER_NAME", "t")
	t.Setenv("GIT_COMMITTER_EMAIL", "t@t")
	sh := func(dir, script string) {
		t.Helper()
		cmd := exec.Command("sh", "-c", script)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", script, err, out)
		}
	}
	origin := filepath.Join(dir, "origin")
	os.MkdirAll(origin, 0o755)
	sh(origin, "git init -q -b main && echo a > f && git add f && git commit -qm a && git branch dev")

	n := &Node{Dir: filepath.Join(dir, "data"), Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}
	ctx := context.Background()
	spec := func(run string) store.RunSpec {
		return store.RunSpec{RunID: run, Kind: "dev", Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-1"}}
	}
	first, _, err := n.prepare(ctx, spec("R-1"), newReporter(n, "R-1", nil), false)
	if err != nil {
		t.Fatal(err)
	}
	// Leave R-1 in the middle of a conflicting merge, still on the task branch.
	sh(first, "git checkout -q -b side HEAD && echo side > f && git commit -qam side && git checkout -q cadora/T-1 && "+
		"echo mine > f && git commit -qam mine && (git merge side >/dev/null 2>&1 || true) && git checkout -q --detach 2>/dev/null; "+
		"test \"$(git symbolic-ref -q HEAD)\" = refs/heads/cadora/T-1")

	// The kept worktrees here are not on the reuse record (left by an older version, or by a run whose
	// directory could not be reused), so each run adds its own.
	os.Remove(n.reusePath())
	second, _, err := n.prepare(ctx, spec("R-2"), newReporter(n, "R-2", nil), false)
	if err != nil {
		t.Fatalf("rework run could not prepare: %v", err)
	}
	if b, _ := git(ctx, second, "symbolic-ref", "--short", "HEAD"); strings.TrimSpace(b) != "cadora/T-1" {
		t.Fatalf("R-2 is on %q", b)
	}

	// R-1 itself stays (detached) until the control plane says it can go.
	if _, err := git(ctx, first, "symbolic-ref", "-q", "HEAD"); err == nil {
		t.Fatal("R-1 still has the task branch")
	}
	if got := branchHolder(fmt.Errorf("git worktree: exit status 255: fatal: cannot force update the branch 'b' used by worktree at '/x/work/R-9'")); got != "/x/work/R-9" {
		t.Fatalf("branchHolder = %q", got)
	}

	// A rebase left half done keeps the branch even with HEAD detached: R-2 is superseded and removed.
	sh(second, "git checkout -q -b side2 && echo s2 > f && git commit -qam s2 && git checkout -q cadora/T-1 && "+
		"echo m2 > f && git commit -qam m2 && (git rebase side2 >/dev/null 2>&1 || true) && test -d \"$(git rev-parse --git-path rebase-merge)\"")
	os.Remove(n.reusePath())
	third, _, err := n.prepare(ctx, spec("R-3"), newReporter(n, "R-3", nil), false)
	if err != nil {
		t.Fatalf("R-3 could not prepare: %v", err)
	}
	if _, err := os.Stat(second); err == nil {
		t.Fatal("the stuck R-2 worktree is still there")
	}
	second = third

	// Only an idle direct child of work/ is ever dropped.
	n.running["R-3"] = func() {}
	cache := filepath.Dir(filepath.Dir(strings.TrimSpace(strings.TrimPrefix(readFile(t, filepath.Join(second, ".git")), "gitdir: "))))
	for _, p := range []string{second, origin, filepath.Join(n.workRoot(), "..", "repos"), filepath.Join(n.workRoot(), "nope")} {
		if n.dropWorktree(ctx, cache, p) {
			t.Errorf("dropped %s", p)
		}
	}
	if _, err := os.Stat(second); err != nil {
		t.Fatal("removed the worktree of a running run")
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestIntegrateAlreadyIncludedTask(t *testing.T) {
	for _, tc := range []struct {
		name       string
		targetNext bool
	}{
		{name: "same commit"},
		{name: "target moved", targetNext: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			ctx := context.Background()
			t.Setenv("GIT_AUTHOR_NAME", "t")
			t.Setenv("GIT_AUTHOR_EMAIL", "t@t")
			t.Setenv("GIT_COMMITTER_NAME", "t")
			t.Setenv("GIT_COMMITTER_EMAIL", "t@t")
			origin := filepath.Join(root, "origin.git")
			seed := filepath.Join(root, "seed")
			runGit := func(dir string, args ...string) string {
				t.Helper()
				out, err := git(ctx, dir, args...)
				if err != nil {
					t.Fatal(err)
				}
				return strings.TrimSpace(out)
			}
			runGit(root, "init", "-q", "--bare", "-b", "main", origin)
			runGit(root, "init", "-q", "-b", "main", seed)
			runGit(seed, "commit", "--allow-empty", "-qm", "already landed")
			runGit(seed, "branch", "cadora/T-1")
			if tc.targetNext {
				runGit(seed, "commit", "--allow-empty", "-qm", "unrelated target change")
			}
			runGit(seed, "push", "-q", origin, "main", "cadora/T-1")
			originalBranch := runGit(seed, "rev-parse", "cadora/T-1")

			bin := t.TempDir()
			if err := os.WriteFile(filepath.Join(bin, "gh"), []byte("#!/bin/sh\necho 'no commits between branches' >&2\nexit 2\n"), 0o700); err != nil {
				t.Fatal(err)
			}
			t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
			node := &Node{Dir: filepath.Join(root, "data"), Log: log.New(io.Discard, "", 0)}
			spec := store.RunSpec{
				RunID: "R-1", TaskID: "T-1", Kind: "integrate",
				Repo:  store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-1"},
				Merge: store.MergeSpec{Mode: "pr"},
			}
			got := node.integrate(ctx, spec, newReporter(node, spec.RunID, nil))
			if got.Outcome != "succeeded" || !got.Merged || !got.AlreadyIncluded || got.MergeSHA != "" || got.HeadSHA != "" || got.Pushed {
				t.Fatalf("already included task must finish without a PR: %+v", got)
			}
			if raw := runGit(origin, "rev-parse", "cadora/T-1"); raw != originalBranch {
				t.Fatalf("task branch was unnecessarily pushed: got %s, want %s", raw, originalBranch)
			}
		})
	}
}

func TestPrepareTaskBranch(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct{ name, change, wantRef, wantErr string }{
		{"fresh dev", "git checkout -q dev && git commit --allow-empty -qm latest", "dev", ""},
		{"deleted dev", "git branch -D dev", "main", ""}, // or never had one: most connected projects,
		{"fetch failed", "", "", "拉取 origin 失败"},
		{"existing remote", "git branch cadora/T-1 main && git branch -D dev", "cadora/T-1", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newPrepareFixture(t)
			cache, err := f.n.cache(ctx, f.origin, nil)
			if err != nil {
				t.Fatal(err)
			}
			if tc.change == "" {
				gitT(t, cache, "remote", "set-url", "origin", filepath.Join(t.TempDir(), "missing"))
			} else {
				f.sh(f.origin, tc.change)
			}
			spec := store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "dev", Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1", StartBranch: "main"}}
			work, base, err := f.n.prepare(ctx, spec, newReporter(f.n, spec.RunID, nil), false)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) || work != "" || hasRef(ctx, cache, "refs/heads/"+spec.Repo.Branch) {
					t.Fatalf("expected %q without a branch, got work=%q err=%v", tc.wantErr, work, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			want := gitT(t, f.origin, "rev-parse", tc.wantRef)
			if head := gitT(t, work, "rev-parse", "HEAD"); head != want || base != want || gitT(t, work, "branch", "--show-current") != spec.Repo.Branch {
				t.Fatalf("HEAD=%s base=%s want %s", head, base, want)
			}
		})
	}
}

func TestPreparePreservesUnpublishedBranch(t *testing.T) {
	f := newPrepareFixture(t)
	ctx := context.Background()
	spec := store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "dev", Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
	work, _, err := f.n.prepare(ctx, spec, newReporter(f.n, spec.RunID, nil), false)
	if err != nil {
		t.Fatal(err)
	}
	gitT(t, work, "commit", "--allow-empty", "-qm", "unpublished")
	want := gitT(t, work, "rev-parse", "HEAD")
	f.commit(map[string]string{"new": "dev advanced"})
	for _, run := range []string{"R-2", "R-3"} {
		if run == "R-3" {
			// The remote now exists, but lacks the local commit.
			gitT(t, f.origin, "branch", spec.Repo.Branch, "main^")
		}
		spec.RunID = run
		reused, base, err := f.n.prepare(ctx, spec, newReporter(f.n, run, nil), false)
		if err != nil || reused != work || base != want || gitT(t, work, "rev-parse", "HEAD") != want {
			t.Fatalf("%s: reused=%q base=%s want %s err=%v", run, reused, base, want, err)
		}
		f.n.unclaim(run)
	}
}
