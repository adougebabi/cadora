package space

import (
	"context"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func gitT(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func commitFile(t *testing.T, dir, name, content, msg string) {
	t.Helper()
	os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644)
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", msg)
}

// behindRepo: an origin whose task branch has three commits and whose main moved on after the branch
// was cut (another file, no conflict). check is the task's own check; recipe, when set, is the recipe.
func behindRepo(t *testing.T, recipe string) (origin string, node *Node) {
	t.Helper()
	root := t.TempDir()
	for k, v := range map[string]string{"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"} {
		t.Setenv(k, v)
	}
	origin = filepath.Join(root, "origin.git")
	seed := filepath.Join(root, "seed")
	gitT(t, root, "init", "-q", "--bare", "-b", "main", origin)
	gitT(t, root, "init", "-q", "-b", "main", seed)
	if recipe != "" {
		os.MkdirAll(filepath.Join(seed, ".cadora", "recipes"), 0o755)
		os.WriteFile(filepath.Join(seed, ".cadora", "recipes", "verify.yaml"), []byte(recipe), 0o644)
	}
	commitFile(t, seed, "a.txt", "one\n", "base")
	gitT(t, seed, "checkout", "-q", "-b", "cadora/T-1")
	commitFile(t, seed, "task.txt", "1\n", "task step 1")
	commitFile(t, seed, "task.txt", "2\n", "task step 2")
	commitFile(t, seed, "task.txt", "3\n", "task step 3")
	gitT(t, seed, "checkout", "-q", "main")
	commitFile(t, seed, "other.txt", "other\n", "another task landed")
	gitT(t, seed, "push", "-q", origin, "main", "cadora/T-1")
	return origin, &Node{Dir: filepath.Join(root, "data"), Log: log.New(io.Discard, "", 0)}
}

func integrateSpec(origin string, checks ...model.Check) store.RunSpec {
	return store.RunSpec{RunID: "R-1", TaskID: "T-1", Kind: "integrate", Title: "加一个任务文件",
		Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-1"}, Merge: store.MergeSpec{Mode: "direct"}, Checks: checks}
}

// C1 + C2: a branch behind main gets main merged in locally, its checks rerun on the result, the synced
// branch pushed, and then lands on main as exactly one commit with a one-line message.
func TestIntegrateSyncsThenSquashes(t *testing.T) {
	ctx := context.Background()
	origin, node := behindRepo(t, "checks:\n  - id: base\n    run: test -f a.txt\npre_merge: [base]\n")
	before := gitT(t, origin, "rev-parse", "main")
	// The task's own check only passes with main's change merged in: it must run on the synced branch.
	got := node.integrate(ctx, integrateSpec(origin, model.Check{ID: "synced", Run: "test -f other.txt && test -f task.txt"}), newReporter(node, "R-1", nil))
	if got.Outcome != "succeeded" || !got.Merged {
		t.Fatalf("should merge: %+v", got)
	}
	if parent := gitT(t, origin, "rev-parse", "main~1"); parent != before {
		t.Fatalf("main should gain exactly one commit on top of %s, parent is %s", before, parent)
	}
	if n := gitT(t, origin, "rev-list", "--count", "--parents", "main~1..main"); n != "1" {
		t.Fatalf("commits added to main: %s", n)
	}
	if parents := strings.Fields(gitT(t, origin, "log", "-1", "--format=%P", "main")); len(parents) != 1 {
		t.Fatalf("the task's commit must not be a merge commit: %v", parents)
	}
	if msg := gitT(t, origin, "log", "-1", "--format=%B", "main"); msg != "T-1: 加一个任务文件" {
		t.Fatalf("message = %q", msg)
	}
	if body := gitT(t, origin, "show", "main:task.txt"); body != "3" {
		t.Fatalf("task.txt = %q", body)
	}
	if !got.Pushed || got.PushedAt <= 0 || got.MergeSHA != gitT(t, origin, "rev-parse", "main") {
		t.Fatalf("merge sha %s", got.MergeSHA)
	}
	// The synced branch was pushed: it now contains main as it was before the merge.
	if _, err := git(ctx, t.TempDir(), "--git-dir", origin, "merge-base", "--is-ancestor", before, "cadora/T-1"); err != nil {
		t.Fatalf("task branch was not synced: %v", err)
	}
}

// C3: when a check fails after the sync, nothing is merged or pushed and the failed check comes back.
func TestIntegrateStopsWhenChecksFailAfterSync(t *testing.T) {
	ctx := context.Background()
	origin, node := behindRepo(t, "")
	main, branch := gitT(t, origin, "rev-parse", "main"), gitT(t, origin, "rev-parse", "cadora/T-1")
	got := node.integrate(ctx, integrateSpec(origin, model.Check{ID: "no-other", Run: "test ! -f other.txt"}), newReporter(node, "R-1", nil))
	if got.Outcome != "failed" || got.Merged || got.Conflict || len(got.Checks) != 1 || got.Checks[0].Status != "fail" || !strings.Contains(got.Summary, "no-other") {
		t.Fatalf("must stop with the failed check: %+v", got)
	}
	if now := gitT(t, origin, "rev-parse", "main"); now != main {
		t.Fatal("main must not change")
	}
	if now := gitT(t, origin, "rev-parse", "cadora/T-1"); now != branch {
		t.Fatal("task branch must not be pushed")
	}
}

// A sync conflict stops before merging and reports the files; the branch stays as it was.
func TestIntegrateStopsOnSyncConflict(t *testing.T) {
	ctx := context.Background()
	origin, node := mqRepo(t, false, true)
	main, branch := gitT(t, origin, "rev-parse", "main"), gitT(t, origin, "rev-parse", "cadora/T-2")
	spec := integrateSpec(origin)
	spec.TaskID, spec.Repo.Branch = "T-2", "cadora/T-2"
	got := node.integrate(ctx, spec, newReporter(node, "R-1", nil))
	if !got.Conflict || !slices.Contains(got.ConflictFiles, "title.txt") || got.Merged {
		t.Fatalf("got %+v", got)
	}
	if gitT(t, origin, "rev-parse", "main") != main || gitT(t, origin, "rev-parse", "cadora/T-2") != branch {
		t.Fatal("nothing may be pushed on a conflict")
	}
}

// The same batch of target commits is synced once: a branch that already contains main is not merged
// again (no new sync commit), whatever the retry.
func TestTargetSyncOncePerBatch(t *testing.T) {
	ctx := context.Background()
	origin, node := behindRepo(t, "")
	spec := integrateSpec(origin)
	rep := newReporter(node, "R-1", nil)
	work, base, err := node.prepare(ctx, spec, rep, true)
	if err != nil {
		t.Fatal(err)
	}
	var resolved []string
	s := &targetSync{work: work, spec: spec, base: base, rep: rep, autoResolved: &resolved}
	if r := s.run(ctx, false); r != nil {
		t.Fatalf("first sync: %+v", r)
	}
	head := gitT(t, work, "rev-parse", "HEAD")
	if r := s.run(ctx, true); r != nil {
		t.Fatalf("second sync: %+v", r)
	}
	if gitT(t, work, "rev-parse", "HEAD") != head {
		t.Fatal("the same main was merged in twice")
	}
	// The pushed branch already holds this batch: a later run starts from it and does not sync again.
	if r := s.push(ctx); r != nil {
		t.Fatal(r.Summary)
	}
	spec.RunID = "R-2"
	work2, base2, err := node.prepare(ctx, spec, rep, true)
	if err != nil {
		t.Fatal(err)
	}
	s2 := &targetSync{work: work2, spec: spec, base: base2, rep: rep, autoResolved: &resolved}
	if r := s2.run(ctx, false); r != nil || s2.dirty || gitT(t, work2, "rev-parse", "HEAD") != head {
		t.Fatalf("retry synced again: %+v dirty=%v", r, s2.dirty)
	}
}

func TestSquashSubjectIsOneSentence(t *testing.T) {
	for title, want := range map[string]string{
		"加一个问候":         "T-1: 加一个问候",
		"加一个问候\n细节":     "T-1: 加一个问候",
		`{"title":"x"}`: "T-1: 合并任务改动",
		"":              "T-1: 合并任务改动",
	} {
		if got := squashSubject(store.RunSpec{TaskID: "T-1", Title: title}); got != want {
			t.Errorf("%q → %q, want %q", title, got, want)
		}
	}
}

func TestArtifactMergeGate(t *testing.T) {
	for _, mode := range []string{"add", "modify", "delete", "unrelated"} {
		t.Run(mode, func(t *testing.T) {
			origin, node := behindRepo(t, "")
			seed := filepath.Join(filepath.Dir(origin), "seed")
			if err := os.Mkdir(filepath.Join(seed, "artifacts"), 0755); err != nil {
				t.Fatal(err)
			}
			commitFile(t, seed, "artifacts/旧 图.png", "old", "base evidence")
			gitT(t, seed, "push", "-q", origin, "HEAD:dev")
			before := gitT(t, seed, "rev-parse", "HEAD")
			if mode == "add" {
				commitFile(t, seed, "later", "dev", "advance")
				gitT(t, seed, "push", "-q", origin, "HEAD:dev")
				gitT(t, seed, "checkout", "--detach", before)
			}
			switch mode {
			case "add":
				gitT(t, seed, "rm", "artifacts/旧 图.png")
				if err := os.MkdirAll(filepath.Join(seed, "artifacts"), 0755); err != nil {
					t.Fatal(err)
				}
				commitFile(t, seed, "artifacts/a.patch", "diff", "patch")
				commitFile(t, seed, "artifacts/检查 脚本.sh", "test", "script")
			case "modify":
				commitFile(t, seed, "artifacts/旧 图.png", "new", "edit")
			case "delete":
				gitT(t, seed, "rm", "artifacts/旧 图.png")
				gitT(t, seed, "commit", "-m", "cleanup")
			case "unrelated":
				commitFile(t, seed, "artifacts.txt", "ok", "other")
			}
			gitT(t, seed, "push", "-q", origin, "HEAD:refs/heads/task")
			spec := integrateSpec(origin)
			spec.Repo.Target = "dev"
			spec.Repo.Branch = "task"
			dev := gitT(t, origin, "rev-parse", "dev")
			got := node.integrate(context.Background(), spec, newReporter(node, "R-1", nil))
			if mode == "delete" || mode == "unrelated" {
				if !got.Merged {
					t.Fatalf("should merge: %+v", got)
				}
				return
			}
			if got.Outcome != "failed" || !got.NoRetry || got.Merged || gitT(t, origin, "rev-parse", "dev") != dev || !strings.Contains(got.Summary, "任务附件或服务器本地") || strings.Contains(got.Summary, "artifacts/旧 图.png") != (mode == "modify") {
				t.Fatalf("unexpected verdict: %+v", got)
			}
			if mode == "add" && (!strings.Contains(got.Summary, "artifacts/a.patch") || !strings.Contains(got.Summary, "artifacts/检查 脚本.sh")) {
				t.Fatal(got.Summary)
			}
		})
	}
}
