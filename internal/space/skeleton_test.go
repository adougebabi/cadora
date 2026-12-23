package space

// cadora: T-743 C1
// cadora: T-743 C2

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/knowledge"
	"cadora/internal/store"
)

// skeletonOrigin makes a bare origin whose main branch holds files, and a node whose cache clones it.
func skeletonOrigin(t *testing.T, files map[string]string) (*Node, string) {
	t.Helper()
	tmp := t.TempDir()
	run := func(dir string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return string(out)
	}
	seed := filepath.Join(tmp, "seed")
	run(tmp, "init", "-q", "-b", "main", seed)
	for p, body := range files {
		full := filepath.Join(seed, filepath.FromSlash(p))
		os.MkdirAll(filepath.Dir(full), 0o755)
		os.WriteFile(full, []byte(body), 0o644)
	}
	run(seed, "add", "-A")
	run(seed, "commit", "-q", "-m", "seed")
	origin := filepath.Join(tmp, "origin.git")
	run(tmp, "clone", "-q", "--bare", seed, origin)
	return &Node{Dir: filepath.Join(tmp, "node")}, origin
}

// originFiles reads every file on origin's main branch.
func originFiles(t *testing.T, origin string) map[string]string {
	t.Helper()
	list, err := git(context.Background(), origin, "ls-tree", "-r", "--name-only", "main")
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, p := range strings.Fields(list) {
		body, err := git(context.Background(), origin, "show", "main:"+p)
		if err != nil {
			t.Fatal(err)
		}
		out[p] = body
	}
	return out
}

func checkOnce(t *testing.T, n *Node, origin string) store.CheckItem {
	t.Helper()
	items, _, _ := checkRepo(context.Background(), n, store.CheckWant{ProjectID: "p", Repo: origin, Target: "main"})
	for _, it := range items {
		if it.Key == "push" && !it.OK {
			t.Fatalf("push check failed: %+v", items)
		}
		if it.Key == SkeletonCheckKey {
			return it
		}
	}
	t.Fatalf("no skeleton item in %+v", items)
	return store.CheckItem{}
}

// C1: a repository without .cadora gets the skeleton on the target branch during the access check, the
// knowledge sync reads it, and a later check does not create it again (C5).
func TestSkeletonCreatedWhenMissing(t *testing.T) {
	n, origin := skeletonOrigin(t, map[string]string{"README.md": "hi\n"})
	it := checkOnce(t, n, origin)
	if !it.OK || !it.Advisory {
		t.Fatalf("skeleton item: %+v", it)
	}
	got := originFiles(t, origin)
	if got[knowledge.DirectionFile] != SkeletonDirection {
		t.Fatalf("direction.md not created as the skeleton: %q", got[knowledge.DirectionFile])
	}
	for _, p := range []string{".cadora/rules/.gitkeep", ".cadora/specs/.gitkeep", ".cadora/decisions/.gitkeep"} {
		if _, ok := got[p]; !ok {
			t.Fatalf("%s not created; origin has %v", p, got)
		}
	}
	if got["README.md"] != "hi\n" {
		t.Fatalf("README changed: %q", got["README.md"])
	}
	// The skeleton direction is a template: it must not steer work, and PM may still offer to draft one.
	d, err := knowledge.Parse(knowledge.DirectionFile, []byte(got[knowledge.DirectionFile]))
	if err != nil || !knowledge.ParseDirection(d).Unfilled() {
		t.Fatalf("skeleton direction should parse as unfilled: %v", err)
	}
	cache, _ := n.cache(context.Background(), origin, nil)
	if f := lookAtRepo(context.Background(), cache, "origin/main"); f.Direction {
		t.Fatal("the untouched skeleton direction counts as a project description")
	}

	// C4: the knowledge sync reads the direction file.
	_, files, _, err := n.readKnowledge(context.Background(), origin, "main")
	if err != nil || files[knowledge.DirectionFile] != SkeletonDirection {
		t.Fatalf("knowledge sync after init: %v %v", err, files)
	}

	// C5: checking again changes nothing.
	before := strings.TrimSpace(gitOr(context.Background(), origin, "rev-parse", "main"))
	again := checkOnce(t, n, origin)
	after := strings.TrimSpace(gitOr(context.Background(), origin, "rev-parse", "main"))
	if !again.OK || before != after {
		t.Fatalf("second check: %+v, main %s -> %s", again, before, after)
	}
}

// C2: what the repository already has under .cadora stays exactly as it was; only missing parts are added.
func TestSkeletonKeepsExistingFiles(t *testing.T) {
	existing := map[string]string{
		"README.md":                      "hi\n",
		knowledge.DirectionFile:          "# 方向\n\n## 目标\n\n- G1 用户自己写的目标\n",
		".cadora/rules/no-force-push.md": "# 不强推\n\n- 用户已有的规则\n",
		".cadora/recipes/verify.yaml":    "checks: []\n",
	}
	n, origin := skeletonOrigin(t, existing)
	it := checkOnce(t, n, origin)
	if !it.OK {
		t.Fatalf("skeleton item: %+v", it)
	}
	got := originFiles(t, origin)
	for p, body := range existing {
		if got[p] != body {
			t.Fatalf("%s changed: %q, want %q", p, got[p], body)
		}
	}
	if _, ok := got[".cadora/rules/.gitkeep"]; ok {
		t.Fatal("rules/ already had files; no placeholder should be added")
	}
	for _, p := range []string{".cadora/specs/.gitkeep", ".cadora/decisions/.gitkeep"} {
		if _, ok := got[p]; !ok {
			t.Fatalf("missing part %s not added: %v", p, got)
		}
	}
	// C4: the knowledge sync reads the existing direction and rules.
	_, files, _, err := n.readKnowledge(context.Background(), origin, "main")
	if err != nil || files[knowledge.DirectionFile] != existing[knowledge.DirectionFile] || files[".cadora/rules/no-force-push.md"] == "" {
		t.Fatalf("knowledge sync: %v %v", err, files)
	}

	// A complete .cadora gets no commit at all.
	n2, origin2 := skeletonOrigin(t, map[string]string{
		knowledge.DirectionFile: "# 方向\n", ".cadora/rules/a.md": "a\n", ".cadora/specs/b.md": "b\n", ".cadora/decisions/c.md": "c\n",
	})
	before := strings.TrimSpace(gitOr(context.Background(), origin2, "rev-parse", "main"))
	if it := checkOnce(t, n2, origin2); !it.OK {
		t.Fatalf("complete .cadora: %+v", it)
	}
	if after := strings.TrimSpace(gitOr(context.Background(), origin2, "rev-parse", "main")); after != before {
		t.Fatal("a complete .cadora got a new commit")
	}
}

// C3: a refused push is reported on the advisory item and leaves the other checks passing.
func TestSkeletonPushRefusedIsAdvisory(t *testing.T) {
	n, origin := skeletonOrigin(t, map[string]string{"README.md": "hi\n"})
	hook := filepath.Join(origin, "hooks", "pre-receive")
	os.WriteFile(hook, []byte("#!/bin/sh\necho 'protected branch hook declined' >&2\nexit 1\n"), 0o755)
	items, _, _ := checkRepo(context.Background(), n, store.CheckWant{ProjectID: "p", Repo: origin, Target: "main"})
	for _, it := range items {
		switch {
		case it.Key == SkeletonCheckKey:
			if it.OK || !it.Advisory || !strings.Contains(it.Detail, "权限") {
				t.Fatalf("skeleton item: %+v", it)
			}
		case !it.OK:
			t.Fatalf("a refused skeleton push failed another check: %+v", items)
		}
	}
	if _, ok := originFiles(t, origin)[knowledge.DirectionFile]; ok {
		t.Fatal("skeleton pushed despite the hook")
	}
}

// C3: the target moved between the fetch and the push (git conflict): the push is refused without force, the
// item names the conflict, nothing on the remote is overwritten, and the other checks still pass.
func TestSkeletonRemoteConflictIsAdvisory(t *testing.T) {
	n, origin := skeletonOrigin(t, map[string]string{"README.md": "hi\n"})
	ctx := context.Background()
	cache, err := n.cache(ctx, origin, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Someone else pushes to main after this space fetched.
	moved, err := gitWith(ctx, origin, []string{"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t"}, "",
		"commit-tree", "main^{tree}", "-p", "main", "-m", "pushed meanwhile")
	if err != nil {
		t.Fatal(err)
	}
	moved = strings.TrimSpace(moved)
	if _, err := git(ctx, origin, "update-ref", "refs/heads/main", moved); err != nil {
		t.Fatal(err)
	}
	it := initSkeleton(ctx, cache, "main")
	if it.OK || !it.Advisory || !strings.Contains(it.Detail, "git 冲突") {
		t.Fatalf("skeleton item: %+v", it)
	}
	if head := strings.TrimSpace(gitOr(ctx, origin, "rev-parse", "main")); head != moved {
		t.Fatalf("main was overwritten: %s, want %s", head, moved)
	}
}
