package space

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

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
	// Only substitute the delivery instruction; the user's feedback stays verbatim.
	brief := strings.Replace(spec.Brief, "\n## 交付\n写 "+store.PlanOutputPath, "\n## 交付\n写 "+filepath.Join(out, "plan.json"), 1)
	rep.activity("写技术方案")
	res, quotaReset, err := n.runEngine(ctx, eng, spec, work, brief, map[string]string{investigationDirEnv: out}, rep)
	result := store.RunResult{Summary: res.Summary, CostUSD: res.Usage.CostUSD, TokenUsage: res.Usage.TokenUsage, Windows: res.Usage.Windows}
	// The host hands off any new draft before considering engine errors, quota, or timeout.
	// The server decides whether it passes, even on the last repair.
	raw, readErr := readPlanDraft(out)
	if readErr == nil {
		rep.activity("交给系统校验方案")
		if ctx.Err() == nil && len(raw) <= store.MaxPlanDraftBytes {
			n.upload(ctx, spec.RunID, "plan.json", raw, nil)
		}
		result.Outcome, result.PlanDraft = "succeeded", &raw
		return result
	}
	if res.QuotaHit {
		r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD}
		if !res.ResetAt.IsZero() {
			r.ResetAt = res.ResetAt.UnixMilli()
		} else if !quotaReset.IsZero() {
			r.ResetAt = quotaReset.UnixMilli()
		}
		return r
	}
	if ctx.Err() != nil {
		return store.RunResult{}
	}
	if err != nil {
		result.Outcome, result.Summary = "failed", err.Error()
		return result
	}
	if !os.IsNotExist(readErr) {
		result.Outcome, result.Summary = "failed", readErr.Error()
		return result
	}
	// A completed engine turn with no file also goes through the system validator.
	result.Outcome = "succeeded"
	return result
}

func readPlanDraft(out string) ([]byte, error) {
	root, err := os.OpenRoot(out)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat("plan.json")
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("plan.json 必须是普通文件")
	}
	file, err := root.Open("plan.json")
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, store.MaxPlanDraftBytes+1))
}
