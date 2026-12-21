package space

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

// plan runs a technical plan: the plan bot reads the target branch read-only and writes plan.json into the
// run directory. Changes to the repository are thrown away; the plan goes back in the result.
func (n *Node) plan(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	eng, ok := n.engineFor(spec)
	if !ok {
		return failed("这台机器上没有可用的 %s", spec.Engine.Key)
	}
	rep.activity("准备写方案")
	work, _, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	defer func() {
		// A plan never changes the repository.
		git(context.WithoutCancel(ctx), work, "checkout", "-q", "--", ".")
		git(context.WithoutCancel(ctx), work, "clean", "-qfd")
	}()
	out := filepath.Join(n.runDir(spec.RunID), "plan")
	os.RemoveAll(out)
	if err := os.MkdirAll(out, 0o700); err != nil {
		return failed("%v", err)
	}
	// Only substitute the delivery instruction so the user answers stay verbatim.
	brief := strings.Replace(spec.Brief, "\n写 "+store.PlanOutputPath, "\n写 "+filepath.Join(out, "plan.json"), 1)
	if spec.PlanAnswerThrough == 0 {
		brief = strings.ReplaceAll(brief, store.OutPlaceholder, out)
	}
	rep.activity("写技术方案")
	res, quotaReset, err := n.runEngine(ctx, eng, spec, work, brief, map[string]string{investigationDirEnv: out}, rep)
	if res.QuotaHit {
		r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD}
		if !res.ResetAt.IsZero() {
			r.ResetAt = res.ResetAt.UnixMilli()
		} else if !quotaReset.IsZero() {
			r.ResetAt = quotaReset.UnixMilli()
		}
		return r
	}
	result := store.RunResult{Summary: res.Summary, CostUSD: res.Usage.CostUSD, TokenUsage: res.Usage.TokenUsage, Windows: res.Usage.Windows}
	if ctx.Err() != nil {
		return store.RunResult{}
	}
	if err != nil {
		result.Outcome, result.Summary = "failed", err.Error()
		return result
	}
	p, err := readPlan(out, rep.log)
	if err != nil {
		result.Outcome = "failed"
		result.Summary = err.Error() + "：" + firstNonEmptyStr(res.Summary, "方案 bot 没有交回方案")
		rep.log("错误：" + result.Summary)
		return result
	}
	if raw, err := json.Marshal(p); err == nil {
		n.upload(ctx, spec.RunID, "plan.json", raw, nil)
	}
	result.Outcome, result.Plan = "succeeded", p
	result.Summary = firstLine(p.Summary, res.Summary)
	return result
}

func readPlan(out string, log func(string)) (*model.TechPlan, error) {
	raw, err := os.ReadFile(filepath.Join(out, "plan.json"))
	if err != nil {
		return nil, fmt.Errorf("没有写出 plan.json")
	}
	if len(raw) > 256<<10 {
		return nil, fmt.Errorf("plan.json 太大")
	}
	var p model.TechPlan
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("plan.json 不是合法的 JSON（%v）", err)
	}
	if strings.TrimSpace(p.Summary) == "" || len(p.Tasks) == 0 {
		return nil, fmt.Errorf("plan.json 里没有 summary 或 tasks")
	}
	if p.QuestionsError != nil {
		log(fmt.Sprintf("警告：忽略不合法的方案 questions（%v）", p.QuestionsError))
	}
	return &p, nil
}
