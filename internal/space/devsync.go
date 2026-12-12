package space

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"cadora/internal/store"
)

// TargetWatchEvery is how often a space reports the heads of its projects' target branches, so the
// control plane notices pushes made outside the task flow (store.ReportTargetHeads).
var TargetWatchEvery = time.Minute

// watchTargets reads the head of each project's target branch from its remote (no clone or fetch) and
// reports them. At most one report at a time, and not more often than TargetWatchEvery.
func (n *Node) watchTargets(parent context.Context, targets []store.TargetWatch) {
	n.mu.Lock()
	if n.watching || time.Since(n.watched) < TargetWatchEvery {
		n.mu.Unlock()
		return
	}
	n.watching = true
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		n.watching, n.watched = false, time.Now()
		n.mu.Unlock()
	}()
	heads := map[string]string{}
	for _, w := range targets {
		ctx, cancel := context.WithTimeout(parent, time.Minute)
		args := []string{"ls-remote", "--", w.Repo, "refs/heads/" + w.Target}
		if w.WatchMain {
			args = append(args, "refs/heads/main")
		}
		out, err := gitBatch(ctx, "", args...)
		cancel()
		if err != nil {
			continue // the repository check reports access problems
		}
		if sha := remoteHead(out, w.Target); sha != "" {
			heads[w.ProjectID] = sha
		}
		// A missing dev must also surface as a failure, never create it implicitly.
		if main := remoteHead(out, "main"); w.WatchMain && main != "" && main != w.MainSeen {
			if merged := n.syncMain(parent, w, main); merged != "" {
				heads[w.ProjectID] = merged
			}
		}
	}
	if len(heads) == 0 || parent.Err() != nil {
		return
	}
	if _, err := n.call(parent, "POST", "/targets", heads, nil); err != nil {
		n.Log.Printf("report target heads: %v", err)
	}
}

// remoteHead finds branch's sha in `git ls-remote` output.
func remoteHead(out, branch string) string {
	for _, line := range strings.Split(out, "\n") {
		sha, ref, ok := strings.Cut(strings.TrimSpace(line), "\t")
		if ok && ref == "refs/heads/"+branch {
			return sha
		}
	}
	return ""
}

// syncBranch brings a task branch up to date with the latest target after a push from outside the flow:
// the target is merged into the branch, mechanical conflicts are settled by script (the control plane
// verifies again before anything lands), and the branch is pushed. Conflicts left over are not touched
// here: the merge is undone and they are reported, for the task's own dev bot to resolve.
func (n *Node) syncBranch(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	rep.activity("准备同步")
	work, base, err := n.prepare(ctx, spec, rep, true)
	if err != nil {
		r := failed("准备工作区失败：%v", err)
		r.NoBranch = errors.Is(err, errNoBranch)
		return r
	}
	target := "origin/" + spec.Repo.Target
	if _, err := git(ctx, work, "merge-base", "--is-ancestor", target, "HEAD"); err == nil {
		rep.log("任务分支已包含最新的 " + spec.Repo.Target)
		return store.RunResult{Outcome: "succeeded", Summary: "已包含最新的 " + spec.Repo.Target, BaseSHA: base, HeadSHA: base,
			BranchFiles: branchFiles(ctx, work, target)}
	}
	rep.activity("合入最新的 " + spec.Repo.Target)
	var resolved []string
	if _, err := git(ctx, work, "merge", "-q", "--no-edit", target); err != nil {
		files := unmerged(ctx, work)
		if len(files) > 0 {
			var left []string
			left, resolved = autoResolve(ctx, work, true, rep)
			if len(left) > 0 {
				git(ctx, work, "merge", "--abort")
				rep.log("同步时有冲突：" + strings.Join(left, "、"))
				return store.RunResult{Outcome: "failed", Summary: "同步最新的 " + spec.Repo.Target + " 时有冲突", Conflict: true, ConflictFiles: left, BaseSHA: base}
			}
		} else if !merging(ctx, work) {
			git(ctx, work, "merge", "--abort")
			return failed("合入最新的 %s 失败：%v", spec.Repo.Target, err)
		}
	}
	if merging(ctx, work) {
		if _, err := git(ctx, work, "add", "-A"); err != nil {
			return failed("git add: %v", err)
		}
		msg := fmt.Sprintf("%s: 同步最新的 %s", spec.TaskID, spec.Repo.Target)
		if _, err := git(ctx, work, "commit", "-q", "--no-edit", "-m", msg); err != nil {
			return failed("git commit: %v", err)
		}
	}
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	commits := countLines(gitOr(ctx, work, "rev-list", base+"..HEAD"))
	if commits > 0 {
		rep.activity("推送分支")
		// A fast-forward of the task branch: a plain push, never forced.
		if _, err := git(ctx, work, "push", "-q", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
			return failed("推送任务分支失败：%v", err)
		}
	}
	return store.RunResult{Outcome: "succeeded", Summary: "已合入最新的 " + spec.Repo.Target, Commits: commits, BaseSHA: base, HeadSHA: head,
		Pushed: commits > 0, BranchFiles: branchFiles(ctx, work, target), AutoResolved: resolved}
}
