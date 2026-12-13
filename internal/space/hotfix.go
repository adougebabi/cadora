package space

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/onboard"
	"cadora/internal/store"
)

func (n *Node) syncMain(parent context.Context, w store.TargetWatch, main string) string {
	h := store.Hotfix{ProjectID: w.ProjectID, Repo: w.Repo, Main: main}
	if _, err := n.call(parent, "POST", "/hotfix", h, &h.Lease); err != nil {
		n.Log.Printf("claim main sync %s: %v", w.ProjectID, err)
		return ""
	}
	if h.Lease == 0 {
		return ""
	}
	ctx, cancel := context.WithTimeout(parent, 2*time.Minute)
	defer cancel()
	var head string
	h.Outcome, h.Detail, head = n.mergeMain(ctx, w, main)
	if len(h.Detail) > 8192 {
		h.Detail = h.Detail[:8192] + "…"
	}
	if _, err := n.call(parent, "POST", "/hotfix", h, nil); err != nil {
		n.Log.Printf("report main sync %s: %v", w.ProjectID, err)
	}
	return head
}

// Use a bare object cache: no task checkout, conflict resolution or branch
// cleanup. The two parents preserve both dev's first-parent history and main.
func (n *Node) mergeMain(ctx context.Context, w store.TargetWatch, main string) (outcome, detail, head string) {
	dir := filepath.Join(n.Dir, "space", "hotfix", fmt.Sprintf("%x", sha256.Sum256([]byte(w.ProjectID+"\x00"+w.Repo))))
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "failed", err.Error(), ""
	}
	run := func(args ...string) (string, error) { return gitBatch(ctx, dir, args...) }
	failed := func(step, out string, err error) (string, string, string) {
		return "failed", step + "：" + strings.ReplaceAll(onboard.LastLines(out, err), w.Repo, "origin"), ""
	}
	initArgs := []string{"init", "-q", "--bare"}
	if len(main) == 64 {
		initArgs = append(initArgs, "--object-format=sha256")
	}
	if out, err := run(initArgs...); err != nil {
		return failed("初始化仓库", out, err)
	}
	if out, err := run("fetch", "-q", "--no-tags", "--", w.Repo, "+refs/heads/main:refs/remotes/origin/main", "+refs/heads/dev:refs/remotes/origin/dev"); err != nil {
		return failed("读取 main 和 dev", out, err)
	}
	out, err := run("rev-parse", "refs/remotes/origin/main", "refs/remotes/origin/dev")
	if err != nil {
		return failed("读取分支提交", out, err)
	}
	heads := strings.Fields(out)
	if len(heads) != 2 {
		return "failed", "无法确定 main 和 dev 的提交：" + out, ""
	}
	if heads[0] != main {
		return "superseded", "", ""
	}
	dev := heads[1]
	message := "Merge main hotfix " + main + " into dev"
	if out, err := run("merge-base", "--is-ancestor", main, dev); err == nil {
		// A previous worker may have pushed and lost its report. Recover the
		// announcement from our merge commit without pushing a second time.
		if match, err := run("log", "-1", "--first-parent", "--merges", "--fixed-strings", "--grep="+message, "--format=%P", main+".."+dev); err == nil {
			if parents := strings.Fields(match); len(parents) == 2 && parents[1] == main {
				return "merged", "", dev
			}
		}
		return "included", "", ""
	} else if e, ok := err.(*exec.ExitError); !ok || e.ExitCode() != 1 {
		return failed("检查分支历史", out, err)
	}
	// scripts/ship.sh owns a release merge whose second parent is the
	// released dev head and whose tree is unchanged from that parent.
	if _, err := run("merge-base", "--is-ancestor", main+"^2", dev); err == nil {
		if _, err := run("diff", "--quiet", main+"^2", main); err == nil {
			return "release", "", ""
		}
	}
	out, err = run("merge-tree", "--write-tree", "--name-only", "-z", dev, main)
	tree, rest, _ := strings.Cut(out, "\x00")
	if err != nil {
		if e, ok := err.(*exec.ExitError); ok && e.ExitCode() == 1 && rest != "" {
			files, _, _ := strings.Cut(rest, "\x00\x00")
			return "conflict", "冲突文件：" + strings.ReplaceAll(files, "\x00", "、"), ""
		}
		return failed("合并 main", out, err)
	}
	out, err = run("-c", "user.name=Cadora PM", "-c", "user.email=cadora-bot@localhost", "commit-tree", tree, "-p", dev, "-p", main, "-m", message)
	if err != nil {
		return failed("创建合并提交", out, err)
	}
	head = strings.TrimSpace(out)
	if out, err := run("push", "-q", "--", w.Repo, head+":refs/heads/dev"); err != nil {
		return failed("推送 dev", out, err)
	}
	subjects, _ := run("log", "-10", "--format=%s", dev+".."+main)
	return "merged", strings.TrimSpace(subjects), head
}
