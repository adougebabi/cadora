package space

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/brand"
	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/pricing"
	"cadora/internal/processes"
	"cadora/internal/store"
)

func isCodeDesign(spec store.RunSpec) bool {
	return spec.Kind == "design" && spec.DesignMode == model.DesignModeCode
}

func (n *Node) runLimit(spec store.RunSpec) time.Duration {
	if n.runTimeout != nil {
		return n.runTimeout(spec)
	}
	mins := spec.Engine.MaxMinutes
	if mins <= 0 {
		if spec.Kind == "dev" {
			mins = store.DefaultDevTimeoutMinutes
		} else {
			mins = 1
		}
	}
	return time.Duration(mins) * time.Minute
}

// execute runs one dev run: prepare a worktree on the task branch, run the engine, commit and push.
// Every failure ends in a result report; the control plane decides what happens next.
func (n *Node) execute(parent context.Context, spec store.RunSpec) {
	limit := n.runLimit(spec)
	ctx, cancel := context.WithTimeout(parent, limit)
	defer cancel()
	n.mu.Lock()
	n.running[spec.RunID] = cancel
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		delete(n.running, spec.RunID)
		n.mu.Unlock()
		n.unclaim(spec.RunID)
	}()
	n.Log.Printf("%s: %s on %s", spec.RunID, spec.TaskID, spec.Repo.Branch)

	rep := newReporter(n, spec.RunID, cancel)
	go rep.loop(ctx)
	result := n.do(ctx, spec, rep)
	rep.stop()                            // no new ticker reports; one in flight finishes before the last flush
	rep.flush(context.WithoutCancel(ctx)) // everything logged reaches the control plane before the result

	if parent.Err() != nil {
		return // shutting down: the control plane requeues the run when it goes silent
	}
	if ctx.Err() == context.DeadlineExceeded && result.Outcome == "" {
		mins := spec.Engine.MaxMinutes
		if mins <= 0 && spec.Kind == "dev" {
			mins = store.DefaultDevTimeoutMinutes
		}
		result = store.RunResult{TokenUsage: result.TokenUsage, Windows: result.Windows, Outcome: "failed", TimedOut: true, Summary: fmt.Sprintf("超过 %d 分钟没做完，已停止", mins)}
	}
	if rep.canceled() {
		result = store.RunResult{Outcome: "failed", Summary: "已取消"}
	}
	for attempt := 0; attempt < 5; attempt++ {
		if _, err := n.call(context.WithoutCancel(parent), "POST", "/runs/"+spec.RunID+"/result", result, nil); err == nil {
			break
		} else {
			n.Log.Printf("%s: report result: %v", spec.RunID, err)
			sleep(parent, time.Duration(attempt+1)*2*time.Second)
		}
	}
	n.Log.Printf("%s: %s — %s", spec.RunID, result.Outcome, result.Summary)
	if spec.Kind == "integrate" && result.Merged {
		// The target branch moved: its knowledge may have changed.
		want := store.KnowledgeWant{ProjectID: spec.ProjectID, Repo: spec.Repo.URL, Target: spec.Repo.Target}
		n.wg.Go(func() { n.syncKnowledge(parent, want) })
	}
}

func (n *Node) do(ctx context.Context, spec store.RunSpec, rep *reporter) (result store.RunResult) {
	ctx = processes.WithTask(ctx, n.Dir, spec.TaskID)
	defer n.runStarted(spec.TaskID)()
	ctx, release := n.useDependencies(ctx, spec.Repo.URL, spec.TaskID)
	defer release()
	switch spec.Kind {
	case "verify":
		return n.verify(ctx, spec, rep)
	case "integrate":
		return n.integrate(ctx, spec, rep)
	case "knowledge":
		return n.writeKnowledge(ctx, spec, rep)
	case "resolve":
		return n.resolve(ctx, spec, rep)
	case "sync":
		return n.syncBranch(ctx, spec, rep)
	case "investigate":
		return n.investigate(ctx, spec, rep)
	case "plan":
		return n.plan(ctx, spec, rep)
	}
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	eng, ok := n.engineFor(spec)
	if !ok {
		if spec.Engine.Key == engine.APIEngineKey {
			// Stopped before any request (C4): what is missing and where to fill it in.
			var conf engine.APIConfig
			if spec.Engine.API != nil {
				conf = *spec.Engine.API
			}
			msg := engine.APIEngineSetupHint(engine.APIEngineMissing(conf))
			rep.log(msg)
			return store.RunResult{Outcome: "failed", NoRetry: true, EngineFailure: engine.FailureConfig, Summary: msg}
		}
		return failed("这台机器上没有可用的 %s", spec.Engine.Key)
	}
	// Keep usage even if a later step (commit, upload, etc.) fails.
	var tokens engine.TokenUsage
	var windows []engine.QuotaWindow
	defer func() { result.TokenUsage, result.Windows = tokens, windows }()
	rep.activity("准备工作区")
	if spec.Kind == "design" {
		return n.design(ctx, spec, rep, func(work, brief string, env map[string]string) (string, float64, bool, *store.RunResult) {
			res, quotaReset, err := n.runEngine(ctx, eng, spec, work, brief, env, rep)
			tokens, windows = res.Usage.TokenUsage, res.Usage.Windows
			if res.QuotaHit {
				r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD}
				if !res.ResetAt.IsZero() {
					r.ResetAt = res.ResetAt.UnixMilli()
				} else if !quotaReset.IsZero() {
					r.ResetAt = quotaReset.UnixMilli()
				}
				return "", res.Usage.CostUSD, false, &r
			}
			if err != nil {
				rep.log("错误：" + err.Error())
				return err.Error(), res.Usage.CostUSD, false, nil
			}
			return res.Summary, res.Usage.CostUSD, res.OK, nil
		})
	}
	work, base, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	// Apply the approved design on top of dev before running its setup steps.
	var conflicts []string
	syncBranch := spec.Repo.StartBranch
	if syncBranch != "" && !hasRef(ctx, work, "refs/remotes/origin/"+spec.Repo.Branch) {
		conflicts, err = syncTarget(ctx, work, "origin/"+syncBranch, rep)
		if err != nil {
			return failed("合入设计分支 %s 失败：%v", syncBranch, err)
		}
	}
	// The project's own preparation (prepare.yaml) runs before the engine, in the working directory.
	if msg := n.runPrepare(ctx, spec, work, rep); msg != "" {
		return failed("%s", msg)
	} else if ctx.Err() != nil {
		return store.RunResult{}
	}

	if len(conflicts) == 0 {
		syncBranch = spec.Repo.Target
		conflicts, err = syncTarget(ctx, work, "origin/"+syncBranch, rep)
		if err != nil {
			return failed("合入最新的 %s 失败：%v", syncBranch, err)
		}
	}
	if len(conflicts) > 0 {
		// Both prompts: a resumed session gets only the resume prompt, a fresh one the brief.
		cb := conflictBrief(syncBranch, conflicts)
		spec.Brief += cb
		if spec.Engine.ResumePrompt != "" {
			spec.Engine.ResumePrompt += cb
		}
	}

	rep.activity("开工")
	res, quotaReset, runErr := n.runDev(ctx, eng, spec, work, rep)
	tokens, windows = res.Usage.TokenUsage, res.Usage.Windows
	sessionID, sessionCost := res.SessionID, res.SessionCostUSD

	if res.QuotaHit {
		r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD, SessionID: sessionID, SessionCost: sessionCost, EngineFailure: res.Failure}
		if !res.ResetAt.IsZero() {
			r.ResetAt = res.ResetAt.UnixMilli()
		} else if !quotaReset.IsZero() {
			r.ResetAt = quotaReset.UnixMilli()
		}
		// The next run starts from the task branch: keep what this
		// one got done so far there, instead of losing it to the next run's clean working directory.
		if ctx.Err() == nil {
			r.Pushed = keepUnfinished(ctx, work, base, spec, conflicts, rep, "额度用尽")
		}
		return r
	}
	if ctx.Err() == context.DeadlineExceeded && !rep.canceled() {
		// T-241: single dev run exceeded its time limit. Save and push any progress on the task branch
		// with a fresh bounded context before reporting TimedOut so the control plane frees the slot
		// and requeues the task with its progress intact.
		mins := spec.Engine.MaxMinutes
		if mins <= 0 {
			mins = store.DefaultDevTimeoutMinutes
		}
		reason := fmt.Sprintf("单次开发超过 %d 分钟", mins)
		rep.log(reason + "，停止引擎，保存进度后释放槽位")
		saveCtx, saveCancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer saveCancel()
		pushed := keepUnfinished(saveCtx, work, base, spec, conflicts, rep, reason)
		out := devResult(saveCtx, work, base, spec, res, sessionID, sessionCost)
		out.Pushed = pushed
		out.Outcome = "failed"
		out.TimedOut = true
		out.Summary = fmt.Sprintf("单次开发超过 %d 分钟，已停止并保留已有进度，释放槽位重新排队", mins)
		return out
	}
	if runErr != nil {
		if ctx.Err() != nil {
			return store.RunResult{}
		}
		pushed := keepUnfinished(ctx, work, base, spec, conflicts, rep, "引擎中断")
		out := devResult(ctx, work, base, spec, res, sessionID, sessionCost)
		out.Pushed = pushed
		out.Outcome = "failed"
		out.Summary = runErr.Error()
		rep.log("错误：" + runErr.Error())
		return out
	}
	if ctx.Err() != nil {
		return store.RunResult{}
	}

	if left := unresolved(work, conflicts); len(left) > 0 {
		git(ctx, work, "merge", "--abort")
		if !res.OK {
			// The engine stopped on its own error (API unreachable, CLI crash…): that is the cause, the
			// markers are only what it left untouched. Reporting the markers sent every retry after the
			// conflict instead of the engine.
			why := oneLine(res.Summary)
			if why == "" {
				why = "原因不明"
			}
			out := failed("引擎没有正常结束：%s（合并冲突还没处理：%s）", why, strings.Join(left, "、"))
			out.SessionID, out.SessionCost = sessionID, sessionCost
			if res.Failure != "" {
				out.NoRetry, out.EngineFailure = true, res.Failure
			}
			return out
		}
		return failed("合并冲突没有解决完，仍有冲突标记：%s", strings.Join(left, "、"))
	}

	// Keep whatever the agent left uncommitted, so nothing is lost between runs. With a merge of the
	// target in progress this commit completes it, so the branch history records the target as merged.
	rep.activity("提交改动")
	commitAll := func(summary string) error {
		if dirty, _ := git(ctx, work, "status", "--porcelain"); strings.TrimSpace(dirty) != "" || merging(ctx, work) {
			msg := fmt.Sprintf("%s: %s", spec.TaskID, firstLine(summary, "未提交的改动"))
			if _, err := git(ctx, work, "add", "-A"); err != nil {
				return fmt.Errorf("git add: %v", err)
			}
			if _, err := git(ctx, work, "commit", "-q", "-m", msg); err != nil {
				return fmt.Errorf("git commit: %v", err)
			}
		}
		return nil
	}
	if err := commitAll(res.Summary); err != nil {
		return failed("%v", err)
	}
	// Self-check (selfcheck.go): the task's own checks and regression tests, before verification runs them.
	var dispute string
	if res.OK && ctx.Err() == nil {
		fails := n.selfCheck(ctx, spec, work, rep)
		for round := 1; len(fails) > 0 && round <= SelfCheckRounds && ctx.Err() == nil; round++ {
			if allDisputed(res.Summary, fails) {
				break // the bot says these checks are wrong: another round would not change its mind
			}
			rep.activity(fmt.Sprintf("自检没过，交回修改（第 %d 次）", round))
			fix, err := n.selfCheckFix(ctx, eng, spec, work, sessionID, sessionCost, fails, rep)
			addUsage(&res.Usage, fix.Usage)
			tokens, windows = res.Usage.TokenUsage, res.Usage.Windows
			if fix.SessionID != "" {
				sessionID, sessionCost = fix.SessionID, fix.SessionCostUSD
			}
			if err != nil || fix.QuotaHit || !fix.OK || ctx.Err() != nil {
				rep.log("自检修改没有正常结束，带着现有改动交给验收")
				break
			}
			if s := strings.TrimSpace(fix.Summary); s != "" {
				res.Summary = strings.TrimSpace(res.Summary + "\n自检后修改：" + s)
			}
			if err := commitAll(fix.Summary); err != nil {
				return failed("%v", err)
			}
			fails = n.selfCheck(ctx, spec, work, rep)
		}
		if len(fails) > 0 {
			if why := store.DisputedChecks(res.Summary, fails); why != "" {
				dispute = selfCheckReport(fails) + "\n开发 bot 的异议：\n" + why
				rep.log("自检仍没过：" + strings.Join(checkNames(fails), "、") + "，开发 bot 提了异议，交给 PM 判断")
			} else {
				rep.log("自检仍没过：" + strings.Join(checkNames(fails), "、") + "，交给验收")
			}
		}
	}
	commits := countLines(gitOr(ctx, work, "rev-list", base+"..HEAD"))
	shouldPush := commits > 0
	if !shouldPush && res.OK && spec.Repo.StartBranch != "" {
		if _, err := git(ctx, work, "rev-parse", "--verify", "-q", "origin/"+spec.Repo.Branch); err != nil {
			shouldPush = true
		}
	}
	pushed := false
	var pushErr error
	if shouldPush {
		rep.activity("推送分支")
		if _, pushErr = git(ctx, work, "push", "-q", "--force-with-lease", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); pushErr != nil {
			rep.log(fmt.Sprintf("推送失败：%v", pushErr))
			if !res.OK {
				out := devResult(ctx, work, base, spec, res, sessionID, sessionCost)
				out.Outcome = "failed"
				out.Summary = fmt.Sprintf("改动已提交但推送失败：%v", pushErr)
				return out
			}
		} else {
			pushed = true
		}
	}
	if !res.OK {
		out := devResult(ctx, work, base, spec, res, sessionID, sessionCost)
		out.Pushed = pushed
		out.Outcome = "failed"
		if res.Failure != "" {
			// The model API stopped the run (network, settings): the task stops here with the cause and a
			// way out instead of going round the rework loop on the same error.
			out.NoRetry, out.EngineFailure = true, res.Failure
		}
		if _, err := git(ctx, work, "rev-parse", "--verify", "-q", "origin/"+spec.Repo.Branch); err != nil && !pushed {
			out.NoBranch = true
		}
		return out
	}

	// The bot says it is done: the branch must really be on the origin, ahead of the target, with
	// nothing left behind in the worktree (spec cadora/dev-output-gate). One automatic commit-and-push, then
	// check again; never a force push, never a second retry.
	rep.activity("完成前检查")
	gate := checkDevGate(ctx, work, spec)
	if pushErr != nil && !gate.Passed {
		gate.PushError = oneLine(pushErr.Error())
	}
	if !gate.Passed {
		rep.log("完成前检查没通过：" + gate.Reason())
		gate.First = gate.Reasons
		rep.activity("自动补提交并推送")
		if perr := remedyPush(ctx, work, spec, rep); perr != nil {
			gate.PushError = oneLine(perr.Error())
		} else if gate.PushError != "" {
			gate.PushError = ""
		}
		again := checkDevGate(ctx, work, spec)
		again.First, again.Remedied, again.PushError = gate.First, true, gate.PushError
		gate = again
	}
	out := devResult(ctx, work, base, spec, res, sessionID, sessionCost)
	out.Gate = &gate
	out.SelfCheckDispute = dispute
	out.Pushed = pushed || gate.Remedied && gate.BranchOnRemote && !gate.Unpushed
	if !gate.BranchOnRemote {
		out.NoBranch = true
	}
	if gate.Passed {
		rep.log("完成前检查通过：" + gate.Conclusion())
		out.Outcome = "succeeded"
		return out
	}
	rep.log("补推后仍没通过：" + gate.Reason())
	out.Outcome = "failed"
	out.Summary = "完成前检查没通过：" + gate.Conclusion()
	if s := strings.TrimSpace(res.Summary); s != "" {
		out.Summary += "\nbot 的总结：" + s
	}
	return out
}

// keepUnfinished commits what an interrupted run (quota, timeout, engine error) left in the working
// directory and pushes it to the task branch, so the run that continues the task (in this directory or
// another one, CLI or API) sees it. Nothing is committed while merge conflicts are unresolved. One push,
// no force beyond the usual lease, no retry.
func keepUnfinished(ctx context.Context, work, base string, spec store.RunSpec, conflicts []string, rep *reporter, reason string) bool {
	if reason == "" {
		reason = "运行中断"
	}
	if left := unresolved(work, conflicts); len(left) > 0 {
		rep.log(reason + "时还有没解决的合并冲突，未提交的改动没有保存：" + strings.Join(left, "、"))
		return false
	}
	if dirty, _ := git(ctx, work, "status", "--porcelain"); strings.TrimSpace(dirty) != "" || merging(ctx, work) {
		if _, err := git(ctx, work, "add", "-A"); err != nil {
			rep.log(fmt.Sprintf("%s，保存未提交的改动失败：%v", reason, err))
			return false
		}
		if _, err := git(ctx, work, "commit", "-q", "-m", spec.TaskID+": "+reason+"前的进度（未完成）"); err != nil {
			rep.log(fmt.Sprintf("%s，保存未提交的改动失败：%v", reason, err))
			return false
		}
	}
	if countLines(gitOr(ctx, work, "rev-list", base+"..HEAD")) == 0 {
		return false
	}
	if _, err := git(ctx, work, "push", "-q", "--force-with-lease", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
		rep.log(fmt.Sprintf("%s，已提交的进度推送失败（留在工作目录 %s）：%v", reason, filepath.Base(work), err))
		return false
	}
	rep.log(reason + "，已把目前的进度提交并推到 " + spec.Repo.Branch + "，接着跑的运行从这里继续")
	return true
}

// devResult collects what a dev run leaves on the branch: commits, changed files, head.
func devResult(ctx context.Context, work, base string, spec store.RunSpec, res engine.Result, sessionID string, sessionCost float64) store.RunResult {
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	commits := countLines(gitOr(ctx, work, "rev-list", base+"..HEAD"))
	stats, _ := git(ctx, work, "diff", "--numstat", "-z", base, "HEAD")
	files := parseNumstat(stats)
	out := store.RunResult{Summary: res.Summary, Commits: commits, FilesChanged: len(files), Files: files, BaseSHA: base, HeadSHA: head, CostUSD: res.Usage.CostUSD, SessionID: sessionID, SessionCost: sessionCost,
		BranchFiles: branchFiles(ctx, work, "origin/"+spec.Repo.Target)}
	// The result endpoint accepts 64 KiB. Keep the count even for large changes.
	if data, _ := json.Marshal(out); len(data) > 60<<10 {
		out.Files = nil
	}
	return out
}

// checkDevGate asks the origin itself (not the cached refs) whether the task branch is there, at the
// worktree's HEAD, with at least one commit of its own over the target, and whether the worktree is clean.
func checkDevGate(ctx context.Context, work string, spec store.RunSpec) store.DevGate {
	g := store.DevGate{Branch: spec.Repo.Branch, Target: spec.Repo.Target}
	g.HeadSHA = strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	if out, err := git(ctx, work, "ls-remote", "--heads", "origin", "refs/heads/"+spec.Repo.Branch); err != nil {
		g.RemoteError = oneLine(err.Error())
	} else if f := strings.Fields(out); len(f) > 0 {
		g.BranchOnRemote, g.RemoteSHA = true, f[0]
	}
	g.Unpushed = g.BranchOnRemote && g.RemoteSHA != g.HeadSHA
	// Count on what the origin has when we know that commit, else on the worktree.
	tip := "HEAD"
	if g.BranchOnRemote {
		if _, err := git(ctx, work, "cat-file", "-e", g.RemoteSHA+"^{commit}"); err == nil {
			tip = g.RemoteSHA
		}
	}
	g.NewCommits = countLines(gitOr(ctx, work, "rev-list", "--no-merges", "origin/"+spec.Repo.Target+".."+tip))
	dirty := countLines(gitOr(ctx, work, "status", "--porcelain"))
	if merging(ctx, work) && dirty == 0 {
		dirty = 1
	}
	g.Dirty = dirty
	g.Evaluate()
	return g
}

// remedyPush is the one automatic repair: commit what is left and push without force. A rejected push
// is reported, not retried.
func remedyPush(ctx context.Context, work string, spec store.RunSpec, rep *reporter) error {
	if dirty := strings.TrimSpace(gitOr(ctx, work, "status", "--porcelain")); dirty != "" || merging(ctx, work) {
		if _, err := git(ctx, work, "add", "-A"); err != nil {
			return fmt.Errorf("git add: %w", err)
		}
		if _, err := git(ctx, work, "commit", "-q", "-m", spec.TaskID+": 补提交未提交的改动"); err != nil {
			return fmt.Errorf("git commit: %w", err)
		}
		rep.log("已补提交工作区里剩下的改动")
	}
	if countLines(gitOr(ctx, work, "rev-list", "--no-merges", "origin/"+spec.Repo.Target+"..HEAD")) == 0 {
		return nil // nothing of its own to push: the recheck reports it
	}
	if _, err := git(ctx, work, "push", "-q", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
		rep.log(fmt.Sprintf("补推被拒：%v", err))
		return err
	}
	rep.log("已补推到 " + spec.Repo.Branch)
	return nil
}

func oneLine(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 200 {
		s = string(r[:200]) + "…"
	}
	return s
}

// A push from a sibling worktree can advance a shared tracking ref while
// fetch is transferring objects. Retry once with a fresh snapshot of the refs.
func fetchOrigin(ctx context.Context, dir string, args ...string) error {
	args = append([]string{"fetch", "-q"}, args...)
	out, err := git(ctx, dir, args...)
	if err != nil && ctx.Err() == nil && strings.Contains(out, "cannot lock ref 'refs/remotes/origin/") {
		_, err = git(ctx, dir, args...)
	}
	return err
}

// cache keeps a bare clone of a repository per URL and fetches it.
func (n *Node) cache(ctx context.Context, url string, rep *reporter) (string, error) {
	cache := filepath.Join(n.reposRoot(), store.RepoCacheName(url))
	lock := n.repoLock(cache)
	lock.Lock()
	defer lock.Unlock()
	if _, statErr := os.Stat(cache); os.IsNotExist(statErr) {
		if rep != nil {
			rep.log("克隆仓库 " + url)
		}
		if _, err := gitIn(ctx, "", "clone", "-q", "--bare", url, cache); err != nil {
			return "", err
		}
		if _, err := git(ctx, cache, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"); err != nil {
			return "", err
		}
	}
	if err := fetchOrigin(ctx, cache, "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"); err != nil {
		return "", fmt.Errorf("拉取 origin 失败：%w", err)
	}
	// Conflict resolutions made in any worktree of this cache are recorded and replayed (see autoResolve).
	if strings.TrimSpace(gitOr(ctx, cache, "config", "--get", "rerere.enabled")) != "true" {
		git(ctx, cache, "config", "rerere.enabled", "true")
		git(ctx, cache, "config", "rerere.autoUpdate", "true")
	}
	return cache, nil
}

// errNoBranch: verify or integrate found no task branch on the origin — dev never pushed anything,
// so rerunning that step cannot help; the control plane sends the task back to dev instead.
var errNoBranch = errors.New("no task branch")

func (n *Node) prepare(ctx context.Context, spec store.RunSpec, rep *reporter, needBranch bool) (work, base string, err error) {
	cache, err := n.cache(ctx, spec.Repo.URL, rep)
	if err != nil {
		return "", "", err
	}
	// Resolve only fully qualified refs. A bare clone also has local heads, which
	// can survive a remote deletion or lag behind the latest fetch.
	const remote = "refs/remotes/origin/"
	startRef := remote + spec.Repo.Target
	reusable := spec.Kind == "dev" || isCodeDesign(spec)
	attached := reusable || spec.Kind == "knowledge"
	local := "refs/heads/" + spec.Repo.Branch
	var tip string
	if attached {
		tip = strings.TrimSpace(gitOr(ctx, cache, "rev-parse", "--verify", "-q", local))
	}
	if spec.Kind == "design" && !isCodeDesign(spec) {
		needBranch = false
	} else if spec.Repo.Branch != "" && hasRef(ctx, cache, remote+spec.Repo.Branch) {
		startRef = remote + spec.Repo.Branch
	} else if needBranch {
		return "", "", fmt.Errorf("任务分支 %s 不存在（开发还没推送过）: %w", spec.Repo.Branch, errNoBranch)
	} else if attached {
		// New work starts from the latest dev; a project without that branch starts from its target.
		if hasRef(ctx, cache, remote+"dev") {
			startRef = remote + "dev"
		}
		if tip != "" {
			startRef = local // resume an unpublished task
		}
	}
	base, err = git(ctx, cache, "rev-parse", "--verify", startRef+"^{commit}")
	if err != nil {
		return "", "", fmt.Errorf("分支 %s 不可用：%w", strings.TrimPrefix(startRef, "refs/remotes/"), err)
	}
	base = strings.TrimSpace(base)
	if attached {
		// Create once, before either worktree path. Never force-create over a
		// branch another run might have created since the fetch.
		if tip == "" {
			if _, err := git(ctx, cache, "branch", "--no-track", spec.Repo.Branch, base); err != nil {
				return "", "", fmt.Errorf("创建任务分支 %s 失败：%w", spec.Repo.Branch, err)
			}
		} else if startRef == remote+spec.Repo.Branch && tip != base {
			// Only fast-forward the cache. Never discard unpublished commits.
			if _, err := git(ctx, cache, "merge-base", "--is-ancestor", base, tip); err == nil {
				base = tip
			} else if _, err := git(ctx, cache, "merge-base", "--is-ancestor", tip, base); err != nil {
				return "", "", fmt.Errorf("本地任务分支 %s 无法快进到远端，已保留原分支：%w", spec.Repo.Branch, err)
			} else {
				n.releaseBranch(ctx, cache, spec.Repo.Branch)
				if _, err := git(ctx, cache, "update-ref", local, base, tip); err != nil {
					return "", "", fmt.Errorf("同步任务分支 %s 失败：%w", spec.Repo.Branch, err)
				}
			}
		}
	}
	if reusable {
		// A rework run on the same space continues in the previous run's directory, dependencies and all.
		work = n.reuseWork(ctx, cache, spec, base, rep)
	}
	if work == "" {
		if work, err = n.addWorktree(ctx, cache, spec, base, needBranch, rep); err != nil {
			return "", "", err
		}
	}
	// Commits made by the agent or the executor need an identity even on a fresh machine.
	if name, _ := git(ctx, work, "config", "user.name"); strings.TrimSpace(name) == "" {
		git(ctx, work, "config", "user.name", brand.Name+" bot")
		git(ctx, work, "config", "user.email", brand.Binary+"-bot@localhost")
	}
	// Task outputs under the project's forbidden paths are never staged, by the agent or by the executor.
	excludeOutputs(ctx, work, spec.Repo.Target, rep)
	rep.log(fmt.Sprintf("工作区就绪：%s @ %s", spec.Repo.Branch, base[:min(7, len(base))]))
	return work, base, nil
}

func hasRef(ctx context.Context, cache, ref string) bool {
	_, err := git(ctx, cache, "show-ref", "--verify", "--quiet", ref)
	return err == nil
}

// addWorktree adds a new worktree for the run, <data>/space/work/<run ID>, at base.
func (n *Node) addWorktree(ctx context.Context, cache string, spec store.RunSpec, base string, needBranch bool, rep *reporter) (string, error) {
	// Serialise worktree add/prune with cache fetches and cleanup on the same bare repo:
	// git fetch reads worktrees/*/HEAD and fails with "bad object worktrees/<id>/HEAD"
	// if another goroutine is mid-way through creating or pruning a worktree.
	lock := n.repoLock(cache)
	lock.Lock()
	defer lock.Unlock()
	work := filepath.Join(n.Dir, "space", "work", spec.RunID)
	os.RemoveAll(work)
	git(ctx, cache, "worktree", "prune")
	if needBranch || (spec.Kind == "design" && !isCodeDesign(spec)) || spec.Kind == "investigate" || spec.Kind == "plan" {
		// Verify, integrate, prototype design and investigations only read (and push): a detached HEAD never
		// fights over the branch.
		if _, err := git(ctx, cache, "worktree", "add", "-q", "-f", "--detach", work, base); err != nil {
			return "", err
		}
		return work, nil
	}
	// The latest earlier run's worktree is kept for inspection until the control plane says it can go
	// (see cleanWork); release the task branch from any kept worktree first.
	n.releaseBranch(ctx, cache, spec.Repo.Branch)
	args := []string{"worktree", "add", "-q", work, spec.Repo.Branch}
	_, err := git(ctx, cache, args...)
	if holder := branchHolder(err); holder != "" && n.dropWorktree(ctx, cache, holder) {
		// The kept worktree could not let go of the branch (say, a merge or rebase left half done):
		// this run supersedes it, so it goes and the add is tried once more.
		rep.log("移除占用任务分支的旧工作区 " + filepath.Base(holder))
		_, err = git(ctx, cache, args...)
	}
	if err != nil {
		return "", err
	}
	if spec.Kind == "dev" || isCodeDesign(spec) {
		// A rework run of this task on this space reuses the directory (see reuseWork).
		n.remember(workRecord{Dir: spec.RunID, Task: spec.TaskID, Project: spec.ProjectID, Repo: spec.Repo.URL, Branch: spec.Repo.Branch, Runs: []string{spec.RunID}})
		rep.log("新建工作目录 " + spec.RunID)
	}
	return work, nil
}

// syncTarget merges the latest target into a task branch that fell behind it, before the agent starts.
// The agent's sandbox often cannot write the repository's git metadata, so it cannot rebase or merge
// itself; done here, the branch history records the target as merged and integrate lands it cleanly.
// Mechanical conflicts are settled first (autoResolve; verification follows before anything lands, so
// insertions on both sides are kept too). A conflicting merge is left in progress for the agent to
// resolve; the files that still conflict are returned.
func syncTarget(ctx context.Context, work, target string, rep *reporter) ([]string, error) {
	if _, err := git(ctx, work, "merge-base", "--is-ancestor", target, "HEAD"); err == nil {
		return nil, nil
	}
	rep.activity("合入最新的 " + strings.TrimPrefix(target, "origin/"))
	if _, err := git(ctx, work, "merge", "-q", "--no-edit", target); err != nil {
		if len(unmerged(ctx, work)) == 0 {
			if merging(ctx, work) {
				return nil, nil // rerere replayed every resolution: the commit at the end completes the merge
			}
			git(ctx, work, "merge", "--abort")
			return nil, err
		}
		files, _ := autoResolve(ctx, work, true, rep)
		if len(files) == 0 {
			return nil, nil
		}
		rep.log("合入时有冲突，交给 bot 解决：" + strings.Join(files, "、"))
		return files, nil
	}
	return nil, nil
}

// engineFor finds the run's engine on this machine: built in, defined in the app, or a plugin.
func (n *Node) engineFor(spec store.RunSpec) (engine.Engine, bool) {
	if spec.Engine.Key == engine.APIEngineKey {
		// The API engine (T-216, T-217): an engine of its own, its settings come with the run; nothing is
		// installed on the machine and no CLI process is started. Incomplete settings: not runnable.
		var conf engine.APIConfig
		if spec.Engine.API != nil {
			conf = *spec.Engine.API
		}
		eng := engine.APIEngine{Conf: conf}
		return eng, len(eng.Missing()) == 0
	}
	eng, ok := engine.Get(spec.Engine.Key)
	if spec.Engine.Custom != nil {
		eng, ok = engine.Custom{Def: *spec.Engine.Custom}, true
	} else if d, found := n.customEngine(spec.Engine.Key); !ok && found {
		eng, ok = engine.Custom{Def: d}, true
	}
	return eng, ok && eng.Available()
}

// branchFiles lists the files HEAD changes against target (since their merge base), at most 200.
func branchFiles(ctx context.Context, work, target string) []string {
	files := strings.Fields(gitOr(ctx, work, "diff", "--name-only", target+"...HEAD"))
	return files[:min(len(files), 200)]
}

// merging reports whether a merge is in progress in work.
func merging(ctx context.Context, work string) bool {
	_, err := git(ctx, work, "rev-parse", "-q", "--verify", "MERGE_HEAD")
	return err == nil
}

func conflictBrief(target string, files []string) string {
	return fmt.Sprintf(`
## 先解决合并冲突
工作区里已经把最新的 %s 合进了任务分支，下面这些文件有冲突标记（<<<<<<< / ======= / >>>>>>>）：
- %s

直接编辑这些文件解决冲突：保留 %s 上的改动，再把这个任务的改动接上去，删掉所有冲突标记。
不要自己执行 git rebase、git merge、git reset 或在别处另建副本，结束后执行器会提交，完成这次合并。
`, target, strings.Join(files, "\n- "), target)
}

// unresolved returns the files among the given ones that still contain conflict markers.
func unresolved(work string, files []string) []string {
	var left []string
	for _, f := range files {
		b, err := os.ReadFile(filepath.Join(work, f))
		if err != nil {
			continue // deleted: a valid resolution
		}
		for _, l := range strings.Split(string(b), "\n") {
			if strings.HasPrefix(l, "<<<<<<< ") || strings.HasPrefix(l, ">>>>>>> ") {
				left = append(left, f)
				break
			}
		}
	}
	return left
}

func git(ctx context.Context, dir string, args ...string) (string, error) {
	return gitIn(ctx, dir, args...)
}

func gitIn(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	if dir != "" {
		cmd.Dir = dir
	}
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	out, err := cmd.CombinedOutput()
	if err != nil {
		return string(out), fmt.Errorf("git %s: %v: %s", args[0], err, strings.TrimSpace(string(out)))
	}
	return string(out), nil
}

func gitOr(ctx context.Context, dir string, args ...string) string {
	out, _ := git(ctx, dir, args...)
	return out
}

// With -z a rename has an empty path followed by the old and new names.
func parseNumstat(raw string) []store.FileChange {
	var files []store.FileChange
	for raw != "" {
		var record string
		record, raw, _ = strings.Cut(raw, "\x00")
		plus, rest, ok := strings.Cut(record, "\t")
		if !ok {
			continue
		}
		minus, path, ok := strings.Cut(rest, "\t")
		if !ok {
			continue
		}
		if path == "" {
			_, raw, _ = strings.Cut(raw, "\x00")
			path, raw, _ = strings.Cut(raw, "\x00")
		}
		added, _ := strconv.Atoi(plus)
		deleted, _ := strconv.Atoi(minus)
		if path != "" {
			files = append(files, store.FileChange{Path: path, Added: added, Deleted: deleted, Binary: plus == "-"})
		}
	}
	return files
}

func countLines(s string) int {
	n := 0
	for _, l := range strings.Split(s, "\n") {
		if strings.TrimSpace(l) != "" {
			n++
		}
	}
	return n
}

func firstLine(s, fallback string) string {
	for _, l := range strings.Split(s, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			r := []rune(l)
			if len(r) > 72 {
				return string(r[:72])
			}
			return l
		}
	}
	return fallback
}

// ---------- reporter: batches events every second; each batch is also the heartbeat ----------

type reporter struct {
	n        *Node
	runID    string
	cancelFn context.CancelFunc
	mu       sync.Mutex
	// sending makes reports go one at a time: the last flush (before the result) waits for a batch the
	// ticker has in flight, so no log lines arrive after the run has ended and get dropped.
	sending sync.Mutex
	buf     []store.RunEvent
	cancel  bool
	done    chan struct{}
	once    sync.Once
	// steer carries what he says to the bot while the engine runs (from the control plane's answer to
	// each report); steering is false when nothing takes it (not running an engine that can, or done):
	// then it goes straight back as steer_missed and becomes a note for the next run.
	steer    chan string
	steering bool
}

func newReporter(n *Node, runID string, cancel context.CancelFunc) *reporter {
	return &reporter{n: n, runID: runID, cancelFn: cancel, done: make(chan struct{}), steer: make(chan string, 16)}
}

// steerTo opens (on) or closes the steer channel to a running engine. Closing hands back whatever the
// engine did not take.
func (r *reporter) steerTo(on bool) {
	r.mu.Lock()
	r.steering = on
	r.mu.Unlock()
	if on {
		return
	}
	for {
		select {
		case text := <-r.steer:
			r.missedSteer(text)
		default:
			return
		}
	}
}

// missedSteer reports a steer that did not reach the run, so the next run gets it.
func (r *reporter) missedSteer(text string) {
	r.log("插话没赶上这一轮，下一轮会带上：" + text)
	r.add(store.RunEvent{Kind: "steer_missed", Text: text})
}

func (r *reporter) add(e store.RunEvent) {
	e.At = time.Now().UnixMilli()
	r.mu.Lock()
	r.buf = append(r.buf, e)
	r.mu.Unlock()
}

func (r *reporter) log(text string) { r.add(store.RunEvent{Kind: "log", Text: text}) }
func (r *reporter) activity(text string) {
	r.add(store.RunEvent{Kind: "activity", Text: text})
	r.log("· " + text)
}
func (r *reporter) usage(cost, utilization float64) {
	r.add(store.RunEvent{Kind: "usage", CostUSD: cost, Utilization: utilization})
}

func (r *reporter) canceled() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.cancel
}

func (r *reporter) flush(ctx context.Context) {
	if r.send(ctx) {
		r.send(ctx) // send the missed steers back now: this may be the run's last report
	}
}

// send posts the buffered events once; it reports whether steers were handed back and need sending.
func (r *reporter) send(ctx context.Context) (missed bool) {
	r.sending.Lock()
	defer r.sending.Unlock()
	r.mu.Lock()
	batch := r.buf
	r.buf = nil
	r.mu.Unlock()
	if batch == nil {
		batch = []store.RunEvent{}
	}
	var out struct {
		Cancel bool     `json:"cancel"`
		Steer  []string `json:"steer"`
	}
	if _, err := r.n.call(ctx, "POST", "/runs/"+r.runID+"/events", batch, &out); err != nil {
		r.mu.Lock()
		r.buf = append(batch, r.buf...) // keep them for the next try
		r.mu.Unlock()
		return false
	}
	if len(out.Steer) > 0 {
		r.mu.Lock()
		on := r.steering
		r.mu.Unlock()
		for _, text := range out.Steer {
			if on {
				select {
				case r.steer <- text:
					continue
				default:
				}
			}
			r.missedSteer(text)
			missed = true
		}
	}
	if out.Cancel {
		r.mu.Lock()
		r.cancel = true
		r.mu.Unlock()
		r.cancelFn()
	}
	return missed
}

func (r *reporter) loop(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	last := time.Now()
	for {
		select {
		case <-r.done:
			return
		case <-ctx.Done():
			return
		case <-t.C:
			r.mu.Lock()
			pending := len(r.buf)
			r.mu.Unlock()
			// Send when there is something to say, and at least every 30s as a heartbeat.
			if pending > 0 || time.Since(last) > 30*time.Second {
				r.flush(ctx)
				last = time.Now()
			}
		}
	}
}

func (r *reporter) stop() { r.once.Do(func() { close(r.done) }) }

// releaseBranch detaches any kept worktree that still has the branch checked out. HEAD is detached with
// update-ref rather than checkout, which refuses while the worktree has an unresolved merge.
func (n *Node) releaseBranch(ctx context.Context, cache, branch string) {
	out := gitOr(ctx, cache, "worktree", "list", "--porcelain")
	var path, head string
	for _, line := range strings.Split(out, "\n") {
		if p, ok := strings.CutPrefix(line, "worktree "); ok {
			path, head = p, ""
		}
		if h, ok := strings.CutPrefix(line, "HEAD "); ok {
			head = h
		}
		if line == "branch refs/heads/"+branch && path != "" && head != "" {
			if _, err := git(ctx, path, "update-ref", "--no-deref", "HEAD", head); err != nil {
				n.Log.Printf("release branch %s from %s: %v", branch, path, err)
			}
		}
	}
}

// branchHolder returns the worktree path git names when it refuses to move a branch checked out there.
func branchHolder(err error) string {
	if err == nil {
		return ""
	}
	_, rest, ok := strings.Cut(err.Error(), "used by worktree at '")
	if !ok {
		return ""
	}
	path, _, ok := strings.Cut(rest, "'")
	if !ok {
		return ""
	}
	return path
}

// dropWorktree removes a kept worktree of an earlier run so its branch can be used again. Only a direct
// child of the work root that no run of this space is using goes; it reports whether it went.
func (n *Node) dropWorktree(ctx context.Context, cache, path string) bool {
	name := filepath.Base(path)
	// Git reports the physical path, which can differ from the data path (e.g. macOS /var).
	if !sameDir(filepath.Dir(path), n.workRoot()) || !n.claim(name, cleaner) {
		return false
	}
	defer n.release(name, cleaner)
	p := n.workPath(name)
	if p == "" {
		return false
	}
	if err := os.RemoveAll(p); err != nil {
		n.Log.Printf("drop worktree %s: %v", name, err)
		return false
	}
	if _, err := git(ctx, cache, "worktree", "prune"); err != nil {
		n.Log.Printf("git worktree prune in %s: %v", filepath.Base(cache), err)
	}
	return true
}

// runEngine runs the agent and relays its events to the run log; it reports a quota reset time if seen.
// runDev runs the engine for a dev run. A rework continues the previous engine session (only the failure
// report goes in as the new message) when the control plane offered one for this engine and this run took
// over the working directory that session ran in — the directory-reuse judgement (reuseWork) is the one
// "same space" check, so a rework on another space, or in a new directory, starts fresh with the full
// brief. If the session cannot be continued the run falls back to a fresh session, not to a failure.
func (n *Node) runDev(ctx context.Context, eng engine.Engine, spec store.RunSpec, work string, rep *reporter) (engine.Result, time.Time, error) {
	fresh := spec
	fresh.Engine.SessionID, fresh.Engine.SessionRun, fresh.Engine.ResumePrompt, fresh.Engine.SessionCost = "", "", "", 0
	if spec.Engine.SessionID == "" {
		return n.runEngine(ctx, eng, fresh, work, spec.Brief, nil, rep)
	}
	if prev := n.tookOver(spec.RunID); prev == "" || prev != spec.Engine.SessionRun || strings.TrimSpace(spec.Engine.ResumePrompt) == "" {
		rep.log("上次的引擎会话不在这个工作目录里，开新会话")
		return n.runEngine(ctx, eng, fresh, work, spec.Brief, nil, rep)
	}
	rep.log(fmt.Sprintf("接着上次运行 %s 的引擎会话 %s，只发验收失败报告", spec.Engine.SessionRun, spec.Engine.SessionID))
	res, quotaReset, err := n.runEngine(ctx, eng, spec, work, spec.Engine.ResumePrompt, nil, rep)
	if ctx.Err() != nil || res.QuotaHit || (err == nil && !res.ResumeFailed) {
		return res, quotaReset, err
	}
	why := res.Summary
	if err != nil {
		why = err.Error()
	}
	// Anything the failed attempt left in the directory stays: the fresh session sees it, and it is
	// committed with the rest at the end.
	rep.log("接着上次的会话失败（" + firstLine(why, "原因不明") + "），改开新会话")
	previous := res.Usage
	res, quotaReset, err = n.runEngine(ctx, eng, fresh, work, spec.Brief, nil, rep)
	res.Usage.CostUSD += previous.CostUSD
	res.Usage.CostEstimated = res.Usage.CostEstimated || previous.CostEstimated
	res.Usage.InputTokens += previous.InputTokens
	res.Usage.OutputTokens += previous.OutputTokens
	res.Usage.CachedTokens += previous.CachedTokens
	res.Usage.CacheWriteTokens += previous.CacheWriteTokens
	// Both sessions must have reported for the sum to be a real count.
	res.Usage.Known = res.Usage.Known && previous.Known
	if len(res.Usage.Windows) == 0 {
		res.Usage.Windows = previous.Windows
	}
	return res, quotaReset, err
}

// T-240: the first quota event stops the engine at once instead of letting it sit out the limit with the
// run (and its slot) held. The run then ends as a quota stop: the caller keeps what was done on the task
// branch (keepUnfinished) and reports it, so the control plane frees the slot right away and the task
// waits for the quota without holding it. The event also goes to the control plane straight away.
func (n *Node) runEngine(ctx context.Context, eng engine.Engine, spec store.RunSpec, work, brief string, env map[string]string, rep *reporter) (engine.Result, time.Time, error) {
	events := make(chan engine.Event, 64)
	var wg sync.WaitGroup
	var quotaReset time.Time
	var quotaText string
	var quotaStop bool
	engineCtx, stopEngine := context.WithCancel(ctx)
	defer stopEngine()
	wg.Add(1)
	go func() {
		defer wg.Done()
		for e := range events {
			switch e.Kind {
			case "log":
				rep.log(e.Text)
			case "activity":
				// The engine already logs its own "→ …" line; only update what the bot is doing.
				rep.add(store.RunEvent{Kind: "activity", Text: e.Text})
			case "usage":
				if e.Usage != nil {
					rep.usage(e.Usage.CostUSD, e.Usage.Utilization)
				}
			case "quota":
				quotaReset = e.ResetAt
				quotaText = e.Text
				if !quotaStop {
					quotaStop = true
					ev := store.RunEvent{Kind: "quota", Text: e.Text}
					if !e.ResetAt.IsZero() {
						ev.ResetAt = e.ResetAt.UnixMilli()
					}
					rep.add(ev)
					rep.log("额度用尽，停止引擎，保存进度后释放槽位")
					stopEngine()
				}
			}
		}
	}()
	extra := dependencyEnv(ctx)
	if n.Dir != "" {
		tmp := n.tempDir()
		if os.Getenv("TMPDIR") == "" {
			extra["TMPDIR"] = tmp
		}
		if os.Getenv("GOTMPDIR") == "" {
			extra["GOTMPDIR"] = tmp
		}
	}
	if dir := n.evidenceDir(spec.RunID); dir != "" {
		extra[EvidenceDirEnv] = dir // screenshots, logs, patches: outside the repository (outputs.go)
		if spec.Kind == "dev" {
			// The dev bot starts its browser the way verification does (store.BrowserRule).
			writeBrowser(ctx, dir)
		}
	}
	maps.Copy(extra, env)
	var images []string
	for _, file := range spec.Files {
		if file.InputImage {
			images = append(images, filepath.Join(n.runDir(spec.RunID), file.Path))
		}
	}
	// What he says to the bot while it works reaches the engine (verification judges on its own).
	var steer <-chan string
	if spec.Kind != "verify" && spec.Kind != "integrate" {
		steer = rep.steer
		rep.steerTo(true)
	}
	res, err := eng.Run(engineCtx, engine.Invocation{
		Kind:  spec.Kind,
		Steer: steer, SteerMissed: rep.missedSteer,
		Images:        images,
		DependencyDir: dependencyDir(ctx),
		Dir:           work, Prompt: brief, Model: spec.Engine.Model, Effort: spec.Engine.Effort, Command: spec.Engine.Command, Env: extra,
		SessionID: spec.Engine.SessionID, SessionCostUSD: spec.Engine.SessionCost,
		Limits:   engine.Limits{MaxMinutes: spec.Engine.MaxMinutes, MaxTurns: spec.Engine.MaxTurns},
		ReadOnly: spec.Engine.ReadOnly, OutDir: env[investigationDirEnv],
	}, events)
	if steer != nil {
		rep.steerTo(false)
	}
	close(events)
	wg.Wait()
	if quotaStop && ctx.Err() == nil {
		// Stopped by us for quota, not by the run's own deadline or a cancel: a quota stop whatever the
		// engine made of being stopped (some return an empty result on a canceled context).
		err = nil
		res.QuotaHit, res.OK = true, false
		if res.ResetAt.IsZero() {
			res.ResetAt = quotaReset
		}
		if res.Summary == "" {
			res.Summary = firstLine(quotaText, "引擎报告额度用尽")
		}
	}
	if res.Usage.Model == "" {
		res.Usage.Model = spec.Engine.Model
	}
	if res.Usage.CostUSD == 0 && (res.Usage.InputTokens > 0 || res.Usage.OutputTokens > 0) {
		var priceIn, priceOut float64
		if spec.Engine.API != nil {
			priceIn, priceOut = spec.Engine.API.PriceIn, spec.Engine.API.PriceOut
		}
		if cost, ok := pricing.CalculateWithRates(res.Usage.Model, res.Usage.InputTokens, res.Usage.OutputTokens, res.Usage.CachedTokens, res.Usage.CacheWriteTokens, priceIn, priceOut); ok {
			res.Usage.CostUSD = cost
			res.Usage.CostEstimated = true
			rep.usage(cost, res.Usage.Utilization)
		}
	}
	if res.QuotaHit && quotaText != "" {
		if res.Quota == nil {
			res.Quota = &engine.QuotaReport{Source: "engine"}
		}
		if res.Quota.Raw == "" && res.Quota.RawEvent == "" {
			res.Quota.Raw = quotaText
		}
	}
	if len(res.Denied) > 0 {
		line := engine.DeniedMark + strings.Join(res.Denied, "、")
		rep.log(line)
		// A failed run (or a plan that may come back without a draft) says what was refused: the server
		// stops retrying a run that hit the same wall (store/repeat_stop.go).
		if !res.OK || spec.Kind == "plan" {
			res.Summary = strings.TrimSpace(res.Summary + "\n" + line)
		}
	}
	return res, quotaReset, err
}
