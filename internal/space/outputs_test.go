package space

import (
	"context"
	"io"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

func TestCleanForbidden(t *testing.T) {
	got := cleanForbidden([]string{" docs/screenshots/ ", "/artifacts/", "./out.log", "", "../up", "a/../../b", ".git/hooks", "artifacts/", "x//y/"})
	want := []string{"docs/screenshots/", "artifacts/", "out.log", "x/y/"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestWithExcludeBlock(t *testing.T) {
	user := "# git ls-files --others --exclude-from=.git/info/exclude\n*.swp\n"
	once := withExcludeBlock(user, []string{"artifacts/", "docs/screenshots/"})
	if !strings.HasPrefix(once, user) || !strings.Contains(once, "\n/artifacts/\n/docs/screenshots/\n"+excludeEnd+"\n") {
		t.Fatalf("block not appended after the user's lines:\n%s", once)
	}
	// Rewriting replaces the block, keeps the user's lines, and is stable.
	twice := withExcludeBlock(once, []string{"out/"})
	if strings.Contains(twice, "/artifacts/") || !strings.Contains(twice, "/out/") || !strings.HasPrefix(twice, user) || strings.Count(twice, excludeBegin) != 1 {
		t.Fatalf("block not replaced:\n%s", twice)
	}
	if withExcludeBlock(twice, []string{"out/"}) != twice {
		t.Fatal("not idempotent")
	}
	if got := withExcludeBlock(twice, nil); got != user {
		t.Fatalf("empty list should remove the block, got:\n%q", got)
	}
}

// Every engine run on every project: untracked outputs under the forbidden paths are never staged, not by
// the executor's `git add -A` and not by a plain `git add` from the agent; the rest of the work is.
func TestPrepareExcludesForbiddenOutputs(t *testing.T) {
	for _, tc := range []struct {
		name, recipe string
		ignored      []string
		staged       []string
	}{
		{"default", "", []string{"artifacts/T-1/shot.png"}, []string{"docs/screenshots/a.png", "src.txt"}},
		{"recipe", "forbidden_paths: [docs/screenshots/, debug.log]\n", []string{"docs/screenshots/a.png", "debug.log"}, []string{"artifacts/T-1/shot.png", "src.txt"}},
		{"off", "forbidden_paths: []\n", nil, []string{"artifacts/T-1/shot.png", "src.txt"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			for k, v := range map[string]string{"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"} {
				t.Setenv(k, v)
			}
			origin := filepath.Join(root, "origin")
			gitT(t, root, "init", "-q", "-b", "main", origin)
			if tc.recipe != "" {
				os.MkdirAll(filepath.Join(origin, ".cadora", "recipes"), 0o755)
				os.WriteFile(filepath.Join(origin, ".cadora", "recipes", "verify.yaml"), []byte(tc.recipe), 0o644)
			}
			commitFile(t, origin, "a.txt", "a\n", "base")
			gitT(t, origin, "branch", "dev")

			n := &Node{Dir: filepath.Join(root, "data"), Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}
			spec := store.RunSpec{RunID: "R-1", Kind: "dev", Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-1"}}
			work, _, err := n.prepare(context.Background(), spec, newReporter(n, "R-1", nil), false)
			if err != nil {
				t.Fatal(err)
			}
			for _, f := range append(append([]string{}, tc.ignored...), tc.staged...) {
				os.MkdirAll(filepath.Dir(filepath.Join(work, f)), 0o755)
				os.WriteFile(filepath.Join(work, f), []byte("x"), 0o644)
			}
			gitT(t, work, "add", "-A")
			staged := gitT(t, work, "diff", "--cached", "--name-only")
			for _, f := range tc.ignored {
				if strings.Contains(staged, f) {
					t.Errorf("%s was staged:\n%s", f, staged)
				}
			}
			for _, f := range tc.staged {
				if !strings.Contains(staged, f) {
					t.Errorf("%s was not staged:\n%s", f, staged)
				}
			}
			// Nothing ignored is left to make the worktree look unfinished.
			gitT(t, work, "commit", "-qm", "work")
			if dirty := gitT(t, work, "status", "--porcelain"); dirty != "" {
				t.Errorf("worktree not clean after committing the work: %q", dirty)
			}
		})
	}
}

// The merge check holds for every target, not only dev, and follows the project's recipe.
func TestForbiddenMergeGateFollowsRecipe(t *testing.T) {
	for _, tc := range []struct {
		name, recipe, file string
		refused            bool
	}{
		{"default on main", "", "artifacts/shot.png", true},
		{"recipe path", "forbidden_paths: [docs/screenshots/]\n", "docs/screenshots/a.png", true},
		{"recipe replaces default", "forbidden_paths: [docs/screenshots/]\n", "artifacts/shot.png", false},
		{"off", "forbidden_paths: []\n", "artifacts/shot.png", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			origin, node := behindRepo(t, tc.recipe)
			seed := filepath.Join(filepath.Dir(origin), "seed")
			gitT(t, seed, "checkout", "-q", "cadora/T-1")
			os.MkdirAll(filepath.Dir(filepath.Join(seed, tc.file)), 0o755)
			commitFile(t, seed, tc.file, "png", "evidence")
			gitT(t, seed, "push", "-q", origin, "cadora/T-1")
			main := gitT(t, origin, "rev-parse", "main")
			got := node.integrate(context.Background(), integrateSpec(origin), newReporter(node, "R-1", nil))
			if !tc.refused {
				if !got.Merged {
					t.Fatalf("should merge: %+v", got)
				}
				return
			}
			if got.Merged || !got.NoRetry || gitT(t, origin, "rev-parse", "main") != main ||
				!strings.Contains(got.Summary, tc.file) || !strings.Contains(got.Summary, "不能合入 main") || !strings.Contains(got.Summary, "forbidden_paths") {
				t.Fatalf("unexpected verdict: %+v", got)
			}
		})
	}
}

func TestEngineRunsGetEvidenceDir(t *testing.T) {
	n := &Node{Dir: t.TempDir()}
	dir := n.evidenceDir("R-9")
	if dir == "" || !strings.HasPrefix(dir, filepath.Join(n.Dir, "space", "runs", "R-9")) {
		t.Fatalf("evidence dir %q", dir)
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		t.Fatalf("not created: %v", err)
	}
	if !strings.Contains(store.OutputsRule, EvidenceDirEnv) {
		t.Fatal("the brief rule does not name the environment variable the space sets")
	}
}

// browserProbeEngine checks, from inside the run, that the launcher the brief names is where it says.
type browserProbeEngine struct{ found *bool }

func (browserProbeEngine) Info() engine.Info { return engine.Info{} }
func (browserProbeEngine) Available() bool   { return true }
func (e browserProbeEngine) Run(_ context.Context, inv engine.Invocation, _ chan<- engine.Event) (engine.Result, error) {
	_, err := os.Stat(filepath.Join(inv.Env[EvidenceDirEnv], "browser.cjs"))
	_, jerr := os.Stat(filepath.Join(inv.Env[EvidenceDirEnv], "browser.json"))
	*e.found = err == nil && jerr == nil
	return engine.Result{OK: true}, nil
}

// cadora: T-754 C1
// A dev run starts Chromium the way verification does: browser.cjs is in its evidence directory, and the
// dev brief tells it to use exactly that.
func TestDevRunGetsBrowserLauncher(t *testing.T) {
	t.Setenv(envPlaywright(), "false") // no npx lookup; browser.cjs falls back to the workspace's Playwright
	n := &Node{Dir: t.TempDir(), Log: log.New(io.Discard, "", 0)}
	var found bool
	spec := store.RunSpec{RunID: "R-7", Kind: "dev"}
	if _, _, err := n.runEngine(context.Background(), browserProbeEngine{&found}, spec, t.TempDir(), "brief", nil, newReporter(n, "R-7", nil)); err != nil || !found {
		t.Fatalf("dev run has no browser.cjs in %s (err %v)", EvidenceDirEnv, err)
	}
	if !strings.Contains(store.BrowserRule, EvidenceDirEnv) || !strings.Contains(store.BrowserRule, "browser.cjs") {
		t.Fatal("the dev brief does not point at the launcher the space writes")
	}
}
