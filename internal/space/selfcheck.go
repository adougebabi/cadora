package space

import (
	"context"
	"fmt"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// Dev self-check (2026-12-22: of 170 verifications in three days, 76 failed on the task's own checks
// c1…c4 and the regression tests of its kept criteria — scripts the dev bot could have run itself. Each
// such round cost a 14-minute verification and another dev run). Before a dev run hands over, the space
// runs those same checks on the committed work and gives what fails back to the same engine session.
// Verification is unchanged and still decides. Of the recipe's project-wide checks only those listed in its
// self_check run here (2026-12-28: format and vet, which CI and the merge rerun failed on), and only when
// the change touches their paths.

// SelfCheckRounds is how many times a dev run hands failing checks back to its engine.
const SelfCheckRounds = 2

// selfCheck runs the task's own checks and its kept criteria's regression tests (after the change, and
// before it unless guarded) with the recipe's services up. It returns what failed; nil when everything
// passed or nothing could be run here (no recipe, environment down): that is verification's to report.
func (n *Node) selfCheck(ctx context.Context, spec store.RunSpec, work string, rep *reporter) []flow.CheckResult {
	recipe, _, err := loadRecipe(ctx, work, spec.Repo.Target)
	if err != nil {
		rep.log("自检跳过：读不到验收配方：" + err.Error())
		return nil
	}
	if recipe == nil {
		recipe = &Recipe{}
	}
	changed := strings.Fields(gitOr(ctx, work, "-c", "core.quotepath=false", "diff", "--name-only", "origin/"+spec.Repo.Target+"...HEAD"))
	if len(changed) == 0 {
		changed = nil // unknown: run them all
	}
	projectChecks, _ := skipUntouched(recipe.selfChecks(), changed)
	if len(spec.Checks) == 0 && len(spec.Keep) == 0 {
		if len(projectChecks) == 0 {
			return nil
		}
		// Only project checks (format, vet, typecheck): they need the setup, not the services.
		recipe = &Recipe{Setup: recipe.Setup, Checks: recipe.Checks, SelfCheck: recipe.SelfCheck, Regression: recipe.Regression}
	}
	rep.activity("交付前自检")
	release := n.acquireHeavy(ctx, rep, "交付前自检")
	defer release()
	recipe = recipe.forChecks(work, changed, append(append(append([]model.Check{}, projectChecks...), spec.Checks...),
		recipe.regressionChecks(changed, len(spec.Keep) > 0)...), false)
	env, broken := startEnv(ctx, work, recipe, rep)
	defer env.stop()
	env.changed = changed
	if broken != nil {
		rep.log("自检跳过：验收环境没起来（" + broken.Summary + "），交给验收")
		return nil
	}
	var results []flow.CheckResult
	all := append(append([]model.Check{}, projectChecks...), spec.Checks...)
	for i, c := range all {
		rep.add(store.RunEvent{Kind: "progress", Current: i + 1, Total: len(all), Text: "自检 " + checkProgressLabel(c)})
		results = append(results, env.check(ctx, c, rep))
	}
	results = append(results, n.regressionResults(ctx, spec, work, recipe, env, rep)...)
	var failed []flow.CheckResult
	for _, r := range results {
		if r.Status == "fail" || r.Status == "error" {
			failed = append(failed, r)
		}
	}
	if len(failed) == 0 {
		rep.log(fmt.Sprintf("自检通过：%d 项", len(results)))
	} else {
		rep.log(fmt.Sprintf("自检没过 %d 项：%s", len(failed), strings.Join(checkNames(failed), "、")))
	}
	return failed
}

// selfCheckPrompt is what the engine gets back when the self-check fails.
func selfCheckPrompt(failed []flow.CheckResult) string {
	var b strings.Builder
	b.WriteString("## 交付前自检没通过\n验收会跑下面这些检查，现在没过。把它们修好后 git commit：\n")
	for _, r := range failed {
		fmt.Fprintf(&b, "- %s%s：%s\n", r.ID, criteriaNote(r.Criteria), oneLine(r.Summary))
		if out := strings.TrimSpace(r.Output); out != "" {
			if len(out) > 1500 {
				out = "…" + out[len(out)-1500:]
			}
			b.WriteString("  输出末尾：\n  " + strings.ReplaceAll(out, "\n", "\n  ") + "\n")
		}
	}
	b.WriteString("\n检查本身写错了（命令不对、断言和验收标准说的不一样、是别的任务留下的过时测试而你不能改）时，不要为了迎合它改代码，" +
		"在最后的说明里单独写一行「" + store.DisputeMark + " <检查编号>：原因」，比如「" + store.DisputeMark + " c4：t697 脚本断言的是旧布局」，PM 会先判断。做完后用两三句话说明改了什么。\n")
	return b.String()
}

// allDisputed: the dev bot disputed every failing check.
func allDisputed(summary string, failed []flow.CheckResult) bool {
	for _, f := range failed {
		if store.DisputedChecks(summary, []flow.CheckResult{f}) == "" {
			return false
		}
	}
	return len(failed) > 0
}

// selfCheckReport lists the self-check failures for PM.
func selfCheckReport(failed []flow.CheckResult) string {
	var b strings.Builder
	for _, r := range failed {
		fmt.Fprintf(&b, "- %s%s：%s\n", r.ID, criteriaNote(r.Criteria), oneLine(r.Summary))
		if c := strings.TrimSpace(r.Command); c != "" {
			b.WriteString("  命令：" + truncateStr(c, 300) + "\n")
		}
		if e := strings.TrimSpace(r.FirstError); e != "" {
			b.WriteString("  出错：" + truncateStr(e, 500) + "\n")
		}
	}
	return b.String()
}

// selfChecks are the recipe checks its self_check names, in that order.
func (r *Recipe) selfChecks() []model.Check {
	var out []model.Check
	for _, id := range r.SelfCheck {
		for _, c := range r.Checks {
			if c.ID == id {
				out = append(out, c)
			}
		}
	}
	return out
}

// selfCheckFix hands the failures back to the run's engine session (a fresh session with the brief when
// it cannot be continued; the working directory keeps everything done so far).
func (n *Node) selfCheckFix(ctx context.Context, eng engine.Engine, spec store.RunSpec, work, sessionID string, sessionCost float64, failed []flow.CheckResult, rep *reporter) (engine.Result, error) {
	prompt := selfCheckPrompt(failed)
	cont := spec
	cont.Engine.SessionRun, cont.Engine.ResumePrompt, cont.Engine.SessionCost = "", "", 0
	if sessionID != "" {
		// A resumed session reports its cost cumulatively: SessionCost is what it had cost before.
		cont.Engine.SessionID, cont.Engine.SessionCost = sessionID, sessionCost
		res, _, err := n.runEngine(ctx, eng, cont, work, prompt, nil, rep)
		if ctx.Err() != nil || res.QuotaHit || (err == nil && !res.ResumeFailed) {
			return res, err
		}
		rep.log("接着会话修自检失败，改开新会话")
		previous := res.Usage
		cont.Engine.SessionID, cont.Engine.SessionCost = "", 0
		res, _, err = n.runEngine(ctx, eng, cont, work, spec.Brief+"\n\n"+prompt, nil, rep)
		addUsage(&res.Usage, previous)
		return res, err
	}
	cont.Engine.SessionID = ""
	res, _, err := n.runEngine(ctx, eng, cont, work, spec.Brief+"\n\n"+prompt, nil, rep)
	return res, err
}

// addUsage adds u to dst; the sum is a real count only when both reported.
func addUsage(dst *engine.Usage, u engine.Usage) {
	dst.CostUSD += u.CostUSD
	dst.CostEstimated = dst.CostEstimated || u.CostEstimated
	dst.InputTokens += u.InputTokens
	dst.OutputTokens += u.OutputTokens
	dst.CachedTokens += u.CachedTokens
	dst.CacheWriteTokens += u.CacheWriteTokens
	dst.Known = dst.Known && u.Known
	if len(u.Windows) > 0 {
		dst.Windows = u.Windows
	}
}

// criteriaNote is "（标准 C1,C2）", or nothing for a project check that covers no criterion.
func criteriaNote(ids []string) string {
	if len(ids) == 0 {
		return ""
	}
	return "（标准 " + strings.Join(ids, ",") + "）"
}
