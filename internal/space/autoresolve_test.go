package space

import (
	"context"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"cadora/internal/store"
)

func TestUnionInsertions(t *testing.T) {
	both := "a\n<<<<<<< ours\nfrom target\n||||||| base\n=======\nfrom task\n>>>>>>> theirs\nz\n"
	if got, ok := unionInsertions(both); !ok || got != "a\nfrom target\nfrom task\nz\n" {
		t.Fatalf("insertions: %v %q", ok, got)
	}
	changed := "<<<<<<< ours\nx = 1\n||||||| base\nx = 0\n=======\nx = 2\n>>>>>>> theirs\n"
	if _, ok := unionInsertions(changed); ok {
		t.Fatal("a line both sides changed is not an insertion")
	}
	noNewline := "<<<<<<< ours\nend\n||||||| base\n=======\nmore\n>>>>>>> theirs\n"
	if got, ok := unionInsertions(noNewline); !ok || got != "end\nmore\n" {
		t.Fatalf("%v %q", ok, got)
	}
}

// mqRepo: an origin with main and a task branch that both append a line where the other did, plus a
// go.sum both extended. Returns origin and the node.
// With clash, both also change the same line of title.txt: a real conflict.
func mqRepo(t *testing.T, recipe, clash bool) (string, *Node) {
	t.Helper()
	root := t.TempDir()
	for k, v := range map[string]string{"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"} {
		t.Setenv(k, v)
	}
	origin := filepath.Join(root, "origin.git")
	seed := filepath.Join(root, "seed")
	gitT(t, root, "init", "-q", "--bare", "-b", "main", origin)
	gitT(t, root, "init", "-q", "-b", "main", seed)
	os.WriteFile(filepath.Join(seed, "go.sum"), []byte("a v1 h1:x\n"), 0o644)
	os.WriteFile(filepath.Join(seed, "title.txt"), []byte("v0\n"), 0o644)
	commitFile(t, seed, "routes.txt", "home\nend\n", "base")
	if recipe {
		os.MkdirAll(filepath.Join(seed, ".cadora", "recipes"), 0o755)
		commitFile(t, seed, ".cadora/recipes/verify.yaml", "checks:\n  - id: routes\n    run: grep -q end routes.txt\n", "recipe")
	}
	gitT(t, seed, "checkout", "-q", "-b", "cadora/T-2")
	os.WriteFile(filepath.Join(seed, "go.sum"), []byte("a v1 h1:x\nc v1 h1:z\n"), 0o644)
	if clash {
		os.WriteFile(filepath.Join(seed, "title.txt"), []byte("task title\n"), 0o644)
	}
	commitFile(t, seed, "routes.txt", "home\ntask\nend\n", "task adds a route")
	gitT(t, seed, "checkout", "-q", "main")
	os.WriteFile(filepath.Join(seed, "go.sum"), []byte("a v1 h1:x\nb v1 h1:y\n"), 0o644)
	if clash {
		os.WriteFile(filepath.Join(seed, "title.txt"), []byte("main title\n"), 0o644)
	}
	commitFile(t, seed, "routes.txt", "home\nother\nend\n", "another task adds a route")
	gitT(t, seed, "push", "-q", origin, "main", "cadora/T-2")
	return origin, &Node{Dir: filepath.Join(root, "data"), Log: log.New(io.Discard, "", 0)}
}

// Both sides adding a line at the same place and both extending go.sum merge by script when checks run
// before landing; without a recipe the insertions are left for a bot (go.sum is still safe).
func TestIntegrateSettlesMechanicalConflicts(t *testing.T) {
	ctx := context.Background()
	origin, node := mqRepo(t, true, false)
	spec := store.RunSpec{RunID: "R-1", TaskID: "T-2", Kind: "integrate", Title: "route",
		Repo: store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-2"}, Merge: store.MergeSpec{Mode: "direct"}}
	got := node.integrate(ctx, spec, newReporter(node, spec.RunID, nil))
	if got.Outcome != "succeeded" || !got.Merged {
		t.Fatalf("should merge: %+v", got)
	}
	if !slices.Contains(got.AutoResolved, "routes.txt") || !slices.Contains(got.AutoResolved, "go.sum") {
		t.Fatalf("auto resolved = %v", got.AutoResolved)
	}
	if routes := gitT(t, origin, "show", "main:routes.txt"); routes != "home\nother\ntask\nend" {
		t.Fatalf("routes = %q", routes)
	}
	if sum := gitT(t, origin, "show", "main:go.sum"); sum != "a v1 h1:x\nb v1 h1:y\nc v1 h1:z" {
		t.Fatalf("go.sum = %q", sum)
	}

	origin, node = mqRepo(t, false, false)
	spec.Repo.URL = origin
	got = node.integrate(ctx, spec, newReporter(node, spec.RunID, nil))
	if !got.Conflict || !slices.Equal(got.ConflictFiles, []string{"routes.txt"}) {
		t.Fatalf("without checks the insertion is left: %+v", got)
	}
}

// A resolve run merges the target in, lets the engine fix what is left and pushes the task branch;
// conflict markers left behind fail it.
func TestResolveRun(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name    string
		command string
		ok      bool
	}{
		{"fixed", "printf 'main task title\\n' > title.txt", true},
		{"markers left", "true", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			origin, node := mqRepo(t, false, true)
			before := gitT(t, origin, "rev-parse", "cadora/T-2")
			spec := store.RunSpec{RunID: "R-1", TaskID: "T-2", Kind: "resolve", Brief: "# 解决合并冲突\n",
				Repo:   store.RepoSpec{URL: origin, Target: "main", Branch: "cadora/T-2"},
				Engine: store.EngineSpec{Key: "script", Command: tc.command, MaxMinutes: 1}}
			got := node.resolve(ctx, spec, newReporter(node, spec.RunID, nil))
			after := gitT(t, origin, "rev-parse", "cadora/T-2")
			if !tc.ok {
				if got.Outcome != "failed" || !strings.Contains(got.Summary, "title.txt") || after != before {
					t.Fatalf("markers left must fail without pushing: %+v", got)
				}
				return
			}
			if got.Outcome != "succeeded" || got.Commits == 0 || !slices.Equal(got.ConflictFiles, []string{"title.txt"}) {
				t.Fatalf("resolve: %+v", got)
			}
			// The branch now has main merged in: integrating lands it without conflicts.
			if _, err := git(ctx, t.TempDir(), "--git-dir", origin, "merge-base", "--is-ancestor", "main", "cadora/T-2"); err != nil {
				t.Fatalf("main is not merged into the task branch: %v", err)
			}
			in := node.integrate(ctx, store.RunSpec{RunID: "R-2", TaskID: "T-2", Kind: "integrate", Title: "route",
				Repo: spec.Repo, Merge: store.MergeSpec{Mode: "direct"}}, newReporter(node, "R-2", nil))
			if !in.Merged {
				t.Fatalf("integrate after resolve: %+v", in)
			}
		})
	}
}
