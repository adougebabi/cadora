package space

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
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

// A branch whose first commit conflicts with the target, fixed by merging the target in (what the dev run
// now does before the bot starts), still lands: the rebase replays the first commit and conflicts on every
// try, the squash compares against the merged-in target and does not.
func TestSquashOntoAfterTargetMergedIn(t *testing.T) {
	dir := t.TempDir()
	gitT(t, dir, "init", "-q", "-b", "main")
	gitT(t, dir, "config", "user.name", "t")
	gitT(t, dir, "config", "user.email", "t@t")
	commitFile(t, dir, "a.txt", "one\n", "base")
	gitT(t, dir, "checkout", "-q", "-b", "task")
	commitFile(t, dir, "a.txt", "task\n", "task change")
	gitT(t, dir, "checkout", "-q", "main")
	commitFile(t, dir, "a.txt", "main\n", "main change")
	gitT(t, dir, "checkout", "-q", "task")
	if out, err := git(context.Background(), dir, "merge", "-q", "--no-edit", "main"); err == nil {
		t.Fatalf("expected the merge to conflict: %s", out)
	}
	commitFile(t, dir, "a.txt", "main\ntask\n", "resolve the merge")
	commitFile(t, dir, "b.txt", "more\n", "more task work")
	gitT(t, dir, "checkout", "-q", "--detach")

	ctx := context.Background()
	if _, err := git(ctx, dir, "rebase", "-q", "main"); err == nil {
		t.Fatal("expected the rebase to conflict")
	}
	git(ctx, dir, "rebase", "--abort")

	files, _, err := squashOnto(ctx, dir, "main", "T-1: title", nil)
	if err != nil || len(files) != 0 {
		t.Fatalf("squash: files=%v err=%v", files, err)
	}
	if got := gitT(t, dir, "rev-parse", "HEAD~1"); got != gitT(t, dir, "rev-parse", "main") {
		t.Fatal("squashed commit is not on top of main")
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "a.txt")); string(b) != "main\ntask\n" {
		t.Fatalf("content = %q", b)
	}
	if msg := gitT(t, dir, "log", "-1", "--format=%B"); !strings.HasPrefix(msg, "T-1: title") || !strings.Contains(msg, "- more task work") {
		t.Fatalf("message = %q", msg)
	}
}

// A real conflict is still reported, and the work tree is left on the branch as it was.
func TestSquashOntoRealConflict(t *testing.T) {
	dir := t.TempDir()
	gitT(t, dir, "init", "-q", "-b", "main")
	gitT(t, dir, "config", "user.name", "t")
	gitT(t, dir, "config", "user.email", "t@t")
	commitFile(t, dir, "a.txt", "one\n", "base")
	gitT(t, dir, "checkout", "-q", "-b", "task")
	commitFile(t, dir, "a.txt", "task\n", "task change")
	gitT(t, dir, "checkout", "-q", "main")
	commitFile(t, dir, "a.txt", "main\n", "main change")
	gitT(t, dir, "checkout", "-q", "--detach", "task")
	head := gitT(t, dir, "rev-parse", "HEAD")

	files, _, err := squashOnto(context.Background(), dir, "main", "T-1: title", nil)
	if err != nil || strings.Join(files, ",") != "a.txt" {
		t.Fatalf("files=%v err=%v", files, err)
	}
	if got := gitT(t, dir, "rev-parse", "HEAD"); got != head {
		t.Fatal("HEAD not restored")
	}
	if st := gitT(t, dir, "status", "--porcelain"); st != "" {
		t.Fatalf("dirty tree: %s", st)
	}
}
