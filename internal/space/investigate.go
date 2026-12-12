package space

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

// investigationDirEnv names the run's output directory for the engine (engine.Invocation.OutDir).
const investigationDirEnv = "INVESTIGATION_DIR"

// investigate runs an investigation (design §7.8): the engine looks around read-only on this machine, with
// the target branch checked out for reading, and writes report.json plus evidence into the run directory.
// Changes to the repository are thrown away; the report and evidence are uploaded.
func (n *Node) investigate(ctx context.Context, spec store.RunSpec, rep *reporter) (result store.RunResult) {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	eng, ok := n.engineFor(spec)
	if !ok {
		return failed("这台机器上没有可用的 %s", spec.Engine.Key)
	}
	rep.activity("准备调查")
	work, _, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	defer func() {
		// An investigation never changes the repository.
		git(context.WithoutCancel(ctx), work, "checkout", "-q", "--", ".")
		git(context.WithoutCancel(ctx), work, "clean", "-qfd")
	}()
	out := filepath.Join(n.runDir(spec.RunID), "investigation")
	os.RemoveAll(out)
	if err := os.MkdirAll(filepath.Join(out, "evidence"), 0o700); err != nil {
		return failed("%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	spec.Brief = strings.ReplaceAll(spec.Brief, store.OutPlaceholder, out)
	spec.Engine.ResumePrompt = strings.ReplaceAll(spec.Engine.ResumePrompt, store.OutPlaceholder, out)
	env := map[string]string{investigationDirEnv: out}

	rep.activity("调查中")
	res, quotaReset, err := n.runInvestigation(ctx, eng, spec, work, env, rep)
	if res.QuotaHit {
		r := store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary, CostUSD: res.Usage.CostUSD, SessionID: res.SessionID}
		if !res.ResetAt.IsZero() {
			r.ResetAt = res.ResetAt.UnixMilli()
		} else if !quotaReset.IsZero() {
			r.ResetAt = quotaReset.UnixMilli()
		}
		return r
	}
	result = store.RunResult{Summary: res.Summary, CostUSD: res.Usage.CostUSD, SessionID: res.SessionID, SessionCost: res.SessionCostUSD,
		TokenUsage: res.Usage.TokenUsage, Windows: res.Usage.Windows}
	if ctx.Err() != nil {
		return store.RunResult{}
	}
	if err != nil {
		result.Outcome, result.Summary = "failed", err.Error()
		return result
	}
	inv, err := readReport(out)
	if err != nil {
		result.Outcome = "failed"
		result.Summary = err.Error() + "：" + firstNonEmptyStr(res.Summary, "调查 bot 没有交回报告")
		rep.log("错误：" + result.Summary)
		return result
	}
	rep.activity("上传证据")
	n.uploadEvidence(ctx, spec.RunID, out, inv, rep)
	if raw, err := json.Marshal(inv); err == nil {
		n.upload(ctx, spec.RunID, "report.json", raw, nil)
	}
	result.Outcome = "succeeded"
	result.Investigation = inv
	result.Summary = firstLine(inv.Conclusion, res.Summary)
	return result
}

// runInvestigation continues an earlier investigation's session when there is one (a follow-up); if that
// does not work it starts fresh with the full brief, which carries the follow-up too.
func (n *Node) runInvestigation(ctx context.Context, eng engine.Engine, spec store.RunSpec, work string, env map[string]string, rep *reporter) (engine.Result, time.Time, error) {
	fresh := spec
	fresh.Engine.SessionID, fresh.Engine.SessionRun, fresh.Engine.ResumePrompt, fresh.Engine.SessionCost = "", "", "", 0
	if spec.Engine.SessionID == "" || strings.TrimSpace(spec.Engine.ResumePrompt) == "" {
		return n.runEngine(ctx, eng, fresh, work, spec.Brief, env, rep)
	}
	rep.log("接着上次调查的引擎会话 " + spec.Engine.SessionID)
	res, quotaReset, err := n.runEngine(ctx, eng, spec, work, spec.Engine.ResumePrompt, env, rep)
	if ctx.Err() != nil || res.QuotaHit || (err == nil && !res.ResumeFailed) {
		return res, quotaReset, err
	}
	rep.log("接着上次的会话失败，改开新会话")
	previous := res.Usage.CostUSD
	res, quotaReset, err = n.runEngine(ctx, eng, fresh, work, spec.Brief, env, rep)
	res.Usage.CostUSD += previous
	return res, quotaReset, err
}

// readReport loads and checks report.json.
func readReport(out string) (*model.Investigation, error) {
	raw, err := os.ReadFile(filepath.Join(out, "report.json"))
	if err != nil {
		return nil, fmt.Errorf("没有写出 report.json")
	}
	if len(raw) > 256<<10 {
		return nil, fmt.Errorf("report.json 太大")
	}
	var inv model.Investigation
	if err := json.Unmarshal(raw, &inv); err != nil {
		return nil, fmt.Errorf("report.json 不是合法的 JSON（%v）", err)
	}
	if strings.TrimSpace(inv.Conclusion) == "" {
		return nil, fmt.Errorf("report.json 里没有 conclusion")
	}
	return &inv, nil
}

var imageExt = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".gif": true}

// uploadEvidence uploads the evidence files the report names (inside the output directory only), and
// records each artifact on the report. Missing or oversized files stay listed without an artifact.
func (n *Node) uploadEvidence(ctx context.Context, runID, out string, inv *model.Investigation, rep *reporter) {
	if len(inv.Evidence) > store.MaxEvidence {
		inv.Evidence = inv.Evidence[:store.MaxEvidence]
	}
	for i := range inv.Evidence {
		e := &inv.Evidence[i]
		rel := filepath.Clean(strings.TrimPrefix(e.File, out+"/"))
		if filepath.IsAbs(rel) || strings.HasPrefix(rel, "..") {
			rep.log("证据路径不在输出目录里，跳过：" + e.File)
			continue
		}
		e.File = filepath.ToSlash(rel)
		data, err := os.ReadFile(filepath.Join(out, rel))
		if err != nil || len(data) == 0 || len(data) > store.MaxArtifactBytes {
			rep.log("证据文件读不到或太大，跳过：" + e.File)
			continue
		}
		var up struct {
			ID string `json:"id"`
		}
		name := fmt.Sprintf("evidence-%02d-%s", i+1, path.Base(e.File))
		if _, err := n.upload(ctx, runID, name, data, &up); err != nil {
			rep.log("上传证据失败：" + e.File + "：" + err.Error())
			continue
		}
		e.Artifact = up.ID
		e.Image = imageExt[strings.ToLower(filepath.Ext(e.File))]
	}
}
