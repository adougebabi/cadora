package space

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// aiVerdict is what the AI verify bot writes (store.VerdictFile).
type aiVerdict struct {
	Criteria []aiCriterion `json:"criteria"`
	// Gaps are cases or scenarios the bot thinks the task's checks miss (PM decides; they fail nothing).
	Gaps []string `json:"gaps"`
}

// aiCriterion is the verify bot's verdict on one criterion.
type aiCriterion struct {
	ID       string   `json:"id"`
	Status   string   `json:"status"`
	Reason   string   `json:"reason"`
	Evidence []string `json:"evidence"`
	// Cause of a fail or unverified: "mock" (the scenario or data is missing: the dev bot builds it) or
	// "env" (browser, services or the bot's own script broke: PM). Empty: the task's work is wrong.
	Cause string `json:"cause"`
}

// aiCheck turns the bot's verdict on criterion id (nil: it gave none) into a check result.
func aiCheck(id string, v *aiCriterion) flow.CheckResult {
	r := flow.CheckResult{ID: "ai-" + id, Status: "unverified", Criteria: []string{id}, AI: true, Summary: "验收 bot 没有给出这条的结论"}
	if v == nil {
		return r
	}
	r.Summary = truncateStr(strings.TrimSpace(v.Reason), 600)
	switch strings.ToLower(strings.TrimSpace(v.Status)) {
	case "pass":
		r.Status = "pass"
	case "fail":
		r.Status = "fail"
		r.Output = r.Summary
	}
	if r.Summary == "" {
		r.Summary = "（没有写理由）"
		if r.Status == "pass" {
			// A pass needs a reason: without one it proves nothing.
			r.Status, r.Summary = "unverified", "判断为通过但没有写依据"
		}
	}
	if r.Status != "pass" {
		switch strings.ToLower(strings.TrimSpace(v.Cause)) {
		case flow.CauseMock:
			// Missing scenario or data is the task's to build, not something to wait on the person for.
			r.Status, r.Cause, r.Output = "fail", flow.CauseMock, r.Summary
		case flow.CauseEnv:
			r.Status, r.Cause, r.Output = "error", flow.CauseEnv, r.Summary
		}
	}
	return r
}

// gapChecks are the cases the bot found uncovered (flow.StatusGap), at most ten.
func gapChecks(gaps []string) []flow.CheckResult {
	var out []flow.CheckResult
	for _, g := range gaps {
		if g = strings.TrimSpace(g); g != "" && len(out) < 10 {
			out = append(out, flow.CheckResult{ID: fmt.Sprintf("ai-gap-%d", len(out)+1), Status: flow.StatusGap, Summary: truncateStr(g, 300), AI: true})
		}
	}
	return out
}

// aiJudgement is the AI part of a verify run: one check result per criterion, its evidence, its cost.
type aiJudgement struct {
	issue  string
	checks []flow.CheckResult
	shots  []model.Screenshot
	usage  engine.Result
}

// judgeCriteria lets the verify bot's engine judge the criteria no check covers (spec.Criteria), read-only,
// with the recipe's services still running. Anything that keeps it from answering — no engine here, quota,
// no verdict — leaves those criteria unverified, never passed: the person is told and decides.
// before is the address of the target branch's prebuilt site for "before" screenshots ("": none).
func (n *Node) judgeCriteria(ctx context.Context, spec store.RunSpec, work string, env *verifyEnv, visual bool, rep *reporter, before string, beforeUnavailable bool) aiJudgement {
	var out aiJudgement
	unverified := func(reason string) aiJudgement {
		rep.log("验收 bot 没能判断验收标准：" + reason)
		for _, c := range spec.Criteria {
			out.checks = append(out.checks, flow.CheckResult{ID: "ai-" + c.ID, Status: "unverified", Criteria: []string{c.ID}, Summary: reason, AI: true})
		}
		return out
	}
	script := spec.Usecase != nil && len(spec.Usecase.Files) == 0 // it also writes the use case
	if (!visual && len(spec.Criteria) == 0 && !script) || strings.TrimSpace(spec.Brief) == "" {
		return out
	}
	eng, ok := n.engineFor(spec)
	if !ok {
		return unverified(fmt.Sprintf("这台空间上没有可用的 %s", spec.Engine.Key))
	}
	dir := filepath.Join(n.runDir(spec.RunID), "verdict")
	os.RemoveAll(dir)
	if err := os.MkdirAll(filepath.Join(dir, "evidence"), 0o700); err != nil {
		return unverified(err.Error())
	}
	defer func() {
		// The verify bot never changes the task branch.
		git(context.WithoutCancel(ctx), work, "checkout", "-q", "--", ".")
		git(context.WithoutCancel(ctx), work, "clean", "-qfd")
	}()
	vars := map[string]string{investigationDirEnv: dir}
	if env != nil && len(env.procs) > 0 {
		for k, v := range env.serviceVars() {
			vars[k] = v
		}
	}
	brief := strings.ReplaceAll(spec.Brief, store.OutPlaceholder, dir)
	if env != nil {
		for _, name := range env.names {
			if env.serviceLogs[name] != "" {
				brief += fmt.Sprintf("\n服务 %s 的实时日志见 $SERVICE_LOG_%s，验收结束后随本轮证据上传。引用日志时可将相关行摘录到 $INVESTIGATION_DIR/evidence。\n", name, envName(name))
			}
		}
	}
	writeBrowser(ctx, dir)
	if visual {
		vars["VISUAL_HEAD"] = strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
		vars["VISUAL_BASE"] = strings.TrimSpace(gitOr(ctx, work, "rev-parse", "origin/"+spec.Repo.Target))
		if before != "" {
			vars[beforeURLEnv] = before
		}
		if beforeUnavailable {
			vars[beforeUnavailableEnv] = "1"
		}
		os.WriteFile(filepath.Join(dir, "domaudit.cjs"), domAuditScript, 0600)
		if err := os.WriteFile(filepath.Join(dir, "capture.cjs"), captureScript, 0600); err == nil {
			brief += visualBrief(dir, spec.VisualContext, before != "", beforeUnavailable)
		} else {
			out.issue = "未截到改动位置，截图脚本写入失败"
		}
	}
	if len(spec.Criteria) > 0 {
		rep.activity(fmt.Sprintf("逐条判断 %d 条验收标准", len(spec.Criteria)))
	} else {
		rep.activity("截取改动位置")
	}
	res, _, err := n.runEngine(ctx, eng, spec, work, brief, vars, rep)
	out.usage = res
	switch {
	case ctx.Err() != nil:
		return unverified("验收超时或被取消")
	case res.QuotaHit:
		return unverified("引擎额度用尽")
	case err != nil:
		return unverified(err.Error())
	}
	if visual && out.issue == "" {
		targets := readTargets(dir)
		out.shots, out.issue = n.visualEvidence(ctx, spec.RunID, dir, vars["VISUAL_HEAD"], vars["VISUAL_BASE"], vars, targets)
		if c := domCheck(targets); c != nil {
			out.checks = append(out.checks, *c)
		}
	}
	if len(spec.Criteria) == 0 {
		return out
	}
	verdict, err := readVerdict(dir)
	if err != nil {
		return unverified(err.Error())
	}
	byID := map[string]int{}
	for i, v := range verdict.Criteria {
		byID[strings.TrimSpace(v.ID)] = i
	}
	for _, c := range spec.Criteria {
		var v *aiCriterion
		if i, ok := byID[c.ID]; ok {
			v = &verdict.Criteria[i]
			out.shots = append(out.shots, n.uploadVerdictEvidence(ctx, spec.RunID, dir, c.ID, v.Evidence, !visual, rep)...)
		}
		r := aiCheck(c.ID, v)
		if v != nil && r.Status == "pass" && !proven(dir, *v, spec.CodeProof) {
			r.Status, r.Summary = "unverified", "判断为通过但没有实际操作的证据："+r.Summary
		}
		rep.log(fmt.Sprintf("验收标准 %s：%s — %s", c.ID, r.Status, r.Summary))
		out.checks = append(out.checks, r)
	}
	for _, g := range gapChecks(verdict.Gaps) {
		rep.log("验收 bot 认为缺的用例：" + g.Summary)
		out.checks = append(out.checks, g)
	}
	return out
}

func readVerdict(dir string) (*aiVerdict, error) {
	raw, err := os.ReadFile(filepath.Join(dir, store.VerdictFile))
	if err != nil {
		return nil, fmt.Errorf("验收 bot 没有写出 %s", store.VerdictFile)
	}
	if len(raw) > 256<<10 {
		return nil, fmt.Errorf("%s 太大", store.VerdictFile)
	}
	var v aiVerdict
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, fmt.Errorf("%s 不是合法的 JSON（%v）", store.VerdictFile, err)
	}
	return &v, nil
}

// codeRef is a "file:line" a reason may rest on when only reading the code can settle a criterion.
var codeRef = regexp.MustCompile(`[\w./-]+\.\w+[:：]\s*(L|第)?\d+`)

// proven: the verdict leaves something to check it by — a non-empty evidence file, or (codeProof) the code
// it read. Reading the code does not prove behaviour (2026-12-31): it counts only where RunSpec.CodeProof says so.
func proven(dir string, v aiCriterion, codeProof bool) bool {
	if codeProof && codeRef.MatchString(v.Reason) {
		return true
	}
	for _, f := range v.Evidence {
		if rel, ok := evidencePath(dir, f); ok {
			if st, err := os.Stat(filepath.Join(dir, rel)); err == nil && st.Mode().IsRegular() && st.Size() > 0 {
				return true
			}
		}
	}
	return false
}

// evidencePath is f relative to the output directory; false when it points outside.
func evidencePath(dir, f string) (string, bool) {
	rel := filepath.Clean(strings.TrimPrefix(f, dir+"/"))
	return rel, rel != "." && !filepath.IsAbs(rel) && !strings.HasPrefix(rel, "..")
}

// textExt are the evidence files PM reads as text (requests, command output); maxTextEvidence bounds one.
var textExt = map[string]bool{".txt": true, ".log": true, ".json": true, ".md": true}

const maxTextEvidence = 64 << 10

func (e *verifyEnv) openServiceLog(name string) (*os.File, error) {
	dir := e.evidenceDir
	if dir == "" {
		if e.tempLogs == "" {
			temp, err := os.MkdirTemp("", "cadora-service-logs-")
			if err != nil {
				return nil, err
			}
			e.tempLogs = temp
		}
		dir = e.tempLogs
	}
	return os.CreateTemp(dir, "verdict-service-"+truncateStr(safeName(name), 45)+"-*.log")
}

// uploadServiceLogs attaches the output of the services once the checks and verify bot have finished.
func (n *Node) uploadServiceLogs(ctx context.Context, runID string, env *verifyEnv, rep *reporter) {
	for _, name := range env.names {
		logPath := env.serviceLogs[name]
		if logPath == "" {
			continue
		}
		data, err := serviceLogEvidence(logPath)
		if err == nil && len(data) > 0 {
			var up struct {
				ID string `json:"id"`
			}
			_, err = n.upload(ctx, runID, filepath.Base(logPath), data, &up)
		}
		if err != nil {
			rep.log("附带服务日志失败：" + name + "：" + err.Error())
		}
	}
}

func serviceLogEvidence(logPath string) ([]byte, error) {
	f, err := os.Open(logPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() <= maxTextEvidence {
		return io.ReadAll(io.LimitReader(f, maxTextEvidence))
	}
	const note = "[Earlier service output truncated]\n"
	size := int64(maxTextEvidence - len(note))
	tail, err := io.ReadAll(io.NewSectionReader(f, info.Size()-size, size))
	return append([]byte(note), tail...), err
}

// uploadVerdictEvidence uploads a criterion's evidence (inside the output directory only) as evidence of the
// verify run: text files always, pictures when images is set (a visual run uploads its own screenshots).
func (n *Node) uploadVerdictEvidence(ctx context.Context, runID, dir, criterion string, files []string, images bool, rep *reporter) []model.Screenshot {
	var shots []model.Screenshot
	for i, f := range files {
		if i >= 5 {
			break
		}
		rel, ok := evidencePath(dir, f)
		ext := strings.ToLower(filepath.Ext(rel))
		text := textExt[ext]
		if !ok || (!text && !(images && imageExt[ext])) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, rel))
		if err != nil || len(data) == 0 || len(data) > store.MaxArtifactBytes || (text && len(data) > maxTextEvidence) {
			rep.log("证据文件读不到或太大，跳过：" + rel)
			continue
		}
		var up struct {
			ID string `json:"id"`
		}
		name := fmt.Sprintf("verdict-%s-%02d-%s", safeName(criterion), i+1, path.Base(filepath.ToSlash(rel)))
		if ext == ".json" {
			name += ".txt" // the control plane takes text as .txt, .log or .md
		}
		if _, err := n.upload(ctx, runID, name, data, &up); err != nil {
			rep.log("上传证据失败：" + rel + "：" + err.Error())
			continue
		}
		if !text { // text stays with the run: PM reads it before signing (store.TaskEvidenceText)
			shots = append(shots, model.Screenshot{Name: criterion + " 证据", ArtifactID: up.ID})
		}
	}
	return shots
}

func truncateStr(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}
