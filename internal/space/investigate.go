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
	"cadora/internal/flow"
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
	out, err := n.investigationDir(work)
	if err != nil {
		return failed("%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	spec.Brief = strings.ReplaceAll(spec.Brief, store.OutPlaceholder, out)
	spec.Engine.ResumePrompt = strings.ReplaceAll(spec.Engine.ResumePrompt, store.OutPlaceholder, out)
	env := map[string]string{investigationDirEnv: out}

	var services *verifyEnv
	if spec.Services {
		// Walking a feature (store/journey.go): the merged code runs for real while the bot uses it.
		recipe, _, err := loadRecipe(ctx, work, spec.Repo.Target)
		if err != nil {
			return failed("验收配方有问题：%v", err)
		}
		if recipe == nil || len(recipe.Services) == 0 {
			rep.log("验收配方里没有服务，走通验收只能从命令和代码入手")
		} else {
			release := n.acquireHeavy(ctx, rep, "走通验收")
			defer release()
			var broken *flow.CheckResult
			services, broken = startEnv(ctx, work, recipe, rep)
			defer services.stop()
			if broken != nil {
				return failed("走通验收的服务没起来：%s\n%s", broken.Summary, broken.Output)
			}
			for k, v := range services.serviceVars() {
				env[k] = v
			}
		}
		writeBrowser(ctx, out)
	}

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
	inv, dir, err := readReport(out, n.investigationFallbacks(spec.RunID, work)...)
	if err != nil {
		// The reason stays one short line; what the bot said goes to the run log only.
		result.Outcome = "failed"
		result.Summary = err.Error()
		rep.log("错误：" + result.Summary)
		if said := strings.TrimSpace(res.Summary); said != "" {
			rep.log("调查 bot 最后的输出：" + said)
		}
		return result
	}
	if dir != out {
		rep.log("约定路径 " + filepath.Join(out, "report.json") + " 没有报告，改用 " + filepath.Join(dir, "report.json"))
		out = dir
	}
	rep.activity("上传证据")
	n.uploadEvidence(ctx, spec.RunID, out, inv, rep)
	if raw, err := json.Marshal(inv); err == nil {
		n.upload(ctx, spec.RunID, "report.json", raw, nil)
	}
	if spec.Usecase != nil {
		result.Usecase = n.reproduce(ctx, services, work, out, rep)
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

// investigationDir prepares the directory the bot writes report.json and evidence into: <work root>/<run>-
// investigation, next to the run's working directory. The work root is what the engine is given to write
// to (on a sandboxed space only work/ and repos/ are shared with it; runs/ may belong to root there), so
// the directory sits where the bot can write. It is emptied and checked writable before the run; if it
// cannot be prepared the run fails with the directory and the permission error, instead of the bot
// writing its report somewhere nobody reads.
func (n *Node) investigationDir(work string) (string, error) {
	out := work + "-investigation"
	if err := prepareOutDir(out); err != nil {
		return "", fmt.Errorf("报告目录 %s 不可写（%v）", out, err)
	}
	return out, nil
}

// prepareOutDir empties dir, creates dir/evidence, and checks this user can write into it.
func prepareOutDir(dir string) error {
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(dir, "evidence"), 0o700); err != nil {
		return err
	}
	// MkdirAll succeeds on an existing directory someone else owns; make sure it is really ours to write.
	os.Chmod(dir, 0o700)
	probe := filepath.Join(dir, ".write-check")
	if err := os.WriteFile(probe, nil, 0o600); err != nil {
		return err
	}
	return os.Remove(probe)
}

// investigationFallbacks are the other places a bot may have put report.json: the run directory's
// investigation folder (where earlier versions asked for it), the run's working directory, and an
// investigation folder inside it.
func (n *Node) investigationFallbacks(runID, work string) []string {
	return []string{filepath.Join(n.runDir(runID), "investigation"), work, filepath.Join(work, "investigation")}
}

// readReport loads and checks report.json from out, or else from the first fallback directory that has
// one; it returns the directory the report came from (evidence paths are relative to it).
func readReport(out string, fallbacks ...string) (*model.Investigation, string, error) {
	for _, dir := range append([]string{out}, fallbacks...) {
		if dir == "" {
			continue
		}
		if _, err := os.Stat(filepath.Join(dir, "report.json")); err == nil {
			inv, err := readReportAt(dir)
			return inv, dir, err
		}
	}
	return nil, out, fmt.Errorf("没有写出 report.json")
}

// readReportAt loads and checks dir/report.json.
func readReportAt(dir string) (*model.Investigation, error) {
	raw, err := os.ReadFile(filepath.Join(dir, "report.json"))
	if err != nil {
		return nil, fmt.Errorf("report.json 读不到（%v）", err)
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
		if strings.TrimSpace(e.File) == "" {
			continue // a note or an earlier task, nothing to upload
		}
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
		if strings.EqualFold(path.Ext(name), ".json") {
			name += ".txt" // the server takes no .json artifact; a walk without evidence would not count
		}
		if _, err := n.upload(ctx, runID, name, data, &up); err != nil {
			rep.log("上传证据失败：" + e.File + "：" + err.Error())
			continue
		}
		e.Artifact = up.ID
		e.Image = imageExt[strings.ToLower(filepath.Ext(e.File))]
	}
}
