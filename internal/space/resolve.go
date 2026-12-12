package space

import (
	"context"
	"fmt"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// resolve is the merge queue's second tier: the target is merged into the task branch, what the script
// tier can settle is settled, and the merge bot (usually a cheap model) edits out the remaining conflict
// markers. Nothing else of the task changes. The branch is pushed; the control plane verifies it again
// before it merges, so a wrong resolution is caught there.
func (n *Node) resolve(ctx context.Context, spec store.RunSpec, rep *reporter) (result store.RunResult) {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	var tokens engine.TokenUsage
	var windows []engine.QuotaWindow
	defer func() { result.TokenUsage, result.Windows = tokens, windows }()

	rep.activity("准备解决冲突")
	work, base, err := n.prepare(ctx, spec, rep, true)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	target := "origin/" + spec.Repo.Target
	conflicts, err := syncTarget(ctx, work, target, rep)
	if err != nil {
		return failed("合入最新的 %s 失败：%v", spec.Repo.Target, err)
	}
	summary := "合入最新的 " + spec.Repo.Target + " 没有冲突"
	if len(conflicts) > 0 {
		eng, ok := n.engineFor(spec)
		if !ok {
			return failed("这台机器上没有可用的 %s", spec.Engine.Key)
		}
		rep.activity("解决冲突")
		res, quotaReset, runErr := n.runEngine(ctx, eng, spec, work, spec.Brief+conflictBrief(spec.Repo.Target, conflicts), nil, rep)
		tokens, windows = res.Usage.TokenUsage, res.Usage.Windows
		if res.QuotaHit {
			r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD}
			if !res.ResetAt.IsZero() {
				r.ResetAt = res.ResetAt.UnixMilli()
			} else if !quotaReset.IsZero() {
				r.ResetAt = quotaReset.UnixMilli()
			}
			git(ctx, work, "merge", "--abort")
			return r
		}
		if runErr != nil || ctx.Err() != nil {
			git(ctx, work, "merge", "--abort")
			out := failed("%v", firstNonEmptyStr(errString(runErr), errString(ctx.Err())))
			out.CostUSD = res.Usage.CostUSD
			return out
		}
		if left := unresolved(work, conflicts); len(left) > 0 {
			git(ctx, work, "merge", "--abort")
			out := failed("冲突没有解决完，仍有冲突标记：%s", strings.Join(left, "、"))
			out.CostUSD = res.Usage.CostUSD
			return out
		}
		result.CostUSD = res.Usage.CostUSD
		summary = firstLine(res.Summary, "已解决冲突")
	}
	if merging(ctx, work) {
		rep.activity("提交")
		if _, err := git(ctx, work, "add", "-A"); err != nil {
			return failed("git add: %v", err)
		}
		msg := fmt.Sprintf("%s: 合入最新的 %s 并解决冲突", spec.TaskID, spec.Repo.Target)
		if _, err := git(ctx, work, "commit", "-q", "--no-edit", "-m", msg); err != nil {
			return failed("git commit: %v", err)
		}
	}
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	commits := countLines(gitOr(ctx, work, "rev-list", base+"..HEAD"))
	if commits > 0 {
		rep.activity("推送分支")
		if _, err := git(ctx, work, "push", "-q", "--force-with-lease", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
			return failed("推送任务分支失败：%v", err)
		}
	}
	return store.RunResult{Outcome: "succeeded", Summary: summary, Commits: commits, BaseSHA: base, HeadSHA: head, Pushed: commits > 0,
		CostUSD: result.CostUSD, BranchFiles: branchFiles(ctx, work, target), ConflictFiles: conflicts}
}
