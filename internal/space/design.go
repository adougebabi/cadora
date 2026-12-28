package space

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

// runDir is where a run keeps files outside the repository (prototypes, downloaded attachments).
func (n *Node) runDir(runID string) string { return filepath.Join(n.Dir, "space", "runs", runID) }

// fetchFiles downloads the run's attachments and puts their local paths into the brief ({{file:<path>}}).
func (n *Node) fetchFiles(ctx context.Context, spec *store.RunSpec, rep *reporter) error {
	dir := n.runDir(spec.RunID)
	for _, f := range spec.Files {
		clean := filepath.Clean(f.Path)
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			return fmt.Errorf("附件路径不合法：%s", f.Path)
		}
		dst := filepath.Join(dir, clean)
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		req, _ := http.NewRequestWithContext(ctx, "GET", n.Cfg.Server+"/space/v1/artifacts/"+f.ArtifactID, nil)
		req.Header.Set("Authorization", "Bearer "+n.Cfg.Token)
		res, err := n.HTTP.Do(req)
		if err != nil {
			return err
		}
		data, readErr := io.ReadAll(io.LimitReader(res.Body, store.MaxArtifactBytes+1))
		res.Body.Close()
		if res.StatusCode != 200 {
			return fmt.Errorf("下载附件 %s 失败：%d", f.Path, res.StatusCode)
		}
		if readErr != nil {
			return fmt.Errorf("下载附件 %s 失败：%w", f.Path, readErr)
		}
		if len(data) > store.MaxArtifactBytes {
			return fmt.Errorf("附件 %s 超过大小上限", f.Path)
		}
		if err := os.WriteFile(dst, data, 0o600); err != nil {
			return err
		}
		spec.Brief = strings.ReplaceAll(spec.Brief, "{{file:"+f.Path+"}}", dst)
		rep.log("附件就绪：" + f.Path)
	}
	return nil
}

// NoPreviewServiceMsg is the fixed failure reason when code-mode design has no preview service in verify.yaml.
const NoPreviewServiceMsg = "项目没有可预览的服务：在验收配方里加一个 preview 服务，或者把设计方式改成独立原型"

type designRunFn func(work, brief string, env map[string]string) (summary string, costUSD float64, ok bool, quota *store.RunResult)

// design runs the design bot. In prototype mode it uses a detached read-only checkout and collects a
// self-contained HTML prototype; in code mode it works on the design task's own branch, commits and pushes
// the changes, and screenshots the pages from pages.txt against the verify recipe's preview service.
func (n *Node) design(ctx context.Context, spec store.RunSpec, rep *reporter, run designRunFn) store.RunResult {
	if isCodeDesign(spec) {
		return n.designCode(ctx, spec, rep, run)
	}
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	rep.activity("看现有界面")
	work, _, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	protoDir := filepath.Join(n.runDir(spec.RunID), "prototype")
	os.RemoveAll(protoDir)
	if err := os.MkdirAll(protoDir, 0o700); err != nil {
		return failed("%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	brief := strings.ReplaceAll(spec.Brief, "{{prototype_dir}}", protoDir)
	summary, costUSD, ok, quota := run(work, brief, map[string]string{"PROTOTYPE_DIR": protoDir})
	if quota != nil {
		return *quota
	}
	// A prototype-mode design run never changes the repository.
	git(context.WithoutCancel(ctx), work, "checkout", "-q", "--", ".")
	git(context.WithoutCancel(ctx), work, "clean", "-qfd")
	if ctx.Err() != nil {
		return store.RunResult{}
	}
	html, err := os.ReadFile(filepath.Join(protoDir, "index.html"))
	if err != nil {
		return failed("原型文件没有写出来（%s）：%s", "index.html", firstNonEmptyStr(summary, "设计 bot 没有交付"))
	}
	if len(html) > store.MaxArtifactBytes {
		return failed("原型文件太大（超过 %d MB）", store.MaxArtifactBytes>>20)
	}
	if !ok {
		rep.log("设计 bot 报告没有完全完成，但原型文件已经写出，先交给你看")
	}

	// Screenshots: serve the prototype directory on a local port.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	var shots []model.Screenshot
	var domIssues []string
	if err == nil {
		srv := &http.Server{Handler: http.FileServer(http.Dir(protoDir))}
		go srv.Serve(l)
		port := l.Addr().(*net.TCPAddr).Port
		env := &verifyEnv{work: protoDir, port: port, baseURL: "http://127.0.0.1:" + strconv.Itoa(port)}
		shots, _ = n.screenshots(ctx, env, spec.RunID, []ScreenshotSpec{{Name: "prototype", Path: "/index.html", Viewports: []int{375, 1280}}}, rep)
		domIssues = n.designDomCheck(ctx, env, []ScreenshotSpec{{Name: "原型", Path: "/index.html", Viewports: []int{375, 1280}}}, rep)
		srv.Close()
	}
	rep.activity("上传原型")
	var up struct {
		ID string `json:"id"`
	}
	if _, err := n.upload(ctx, spec.RunID, "prototype.html", html, &up); err != nil {
		return failed("上传原型失败：%v", err)
	}
	res := store.RunResult{Outcome: "succeeded", Summary: summary, CostUSD: costUSD, PrototypeArtifact: up.ID, Screenshots: shots, DomIssues: domIssues}
	if notes, err := os.ReadFile(filepath.Join(protoDir, "notes.md")); err == nil && len(notes) > 0 {
		var nu struct {
			ID string `json:"id"`
		}
		if _, err := n.upload(ctx, spec.RunID, "notes.md", notes, &nu); err == nil {
			res.NotesArtifact = nu.ID
		}
	}
	return res
}

// designCode runs a code-mode design task directly on its own branch, commits and pushes the changes,
// starts the target branch recipe's preview service, and uploads 375px + 1280px screenshots of pages.txt.
func (n *Node) designCode(ctx context.Context, spec store.RunSpec, rep *reporter, run designRunFn) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	noPreview := func() store.RunResult {
		rep.log("错误：" + NoPreviewServiceMsg)
		return store.RunResult{Outcome: "failed", Summary: NoPreviewServiceMsg, NoRetry: true}
	}
	if strings.TrimSpace(spec.Repo.Branch) == "" {
		return failed("设计任务缺少分支名")
	}
	rep.activity("准备工作区")
	work, base, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}

	// Read the verification recipe from the target branch before running the bot:
	// without a preview service, fail immediately with the fixed reason and do not retry.
	recipe, hasRecipe, err := loadRecipe(ctx, work, spec.Repo.Target)
	if err != nil {
		if strings.Contains(err.Error(), "没有 start 命令") {
			return noPreview()
		}
		rep.log("错误：" + err.Error())
		return store.RunResult{Outcome: "failed", Summary: err.Error(), NoRetry: true}
	}
	if !hasRecipe {
		return noPreview()
	}
	sv, hasPreview := previewService(recipe)
	if !hasPreview {
		return noPreview()
	}

	if msg, err := missingPreviewFiles(ctx, work, spec.Repo, recipe.Setup, sv); err != nil {
		return failed("核对预览启动文件失败：%v", err)
	} else if msg != "" {
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg, NoRetry: true}
	}

	protoDir := filepath.Join(n.runDir(spec.RunID), "prototype")
	os.RemoveAll(protoDir)
	if err := os.MkdirAll(protoDir, 0o700); err != nil {
		return failed("%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	if msg := n.runPrepare(ctx, spec, work, rep); msg != "" {
		return failed("%s", msg)
	} else if ctx.Err() != nil {
		return store.RunResult{}
	}

	rep.activity("在代码里做设计")
	brief := strings.ReplaceAll(spec.Brief, "{{prototype_dir}}", protoDir)
	summary, costUSD, ok, quota := run(work, brief, map[string]string{"PROTOTYPE_DIR": protoDir})
	if quota != nil {
		return *quota
	}
	if ctx.Err() != nil {
		return store.RunResult{}
	}

	// Keep and commit whatever the design bot changed, then push the design task branch.
	rep.activity("提交改动")
	if dirty, _ := git(ctx, work, "status", "--porcelain"); strings.TrimSpace(dirty) != "" {
		msg := fmt.Sprintf("%s: %s", spec.TaskID, firstLine(summary, "设计改动"))
		if _, err := git(ctx, work, "add", "-A"); err != nil {
			return failed("git add: %v", err)
		}
		if _, err := git(ctx, work, "commit", "-q", "-m", msg); err != nil {
			return failed("git commit: %v", err)
		}
	}
	head, _ := git(ctx, work, "rev-parse", "HEAD")
	head = strings.TrimSpace(head)
	commits := countLines(gitOr(ctx, work, "rev-list", base+"..HEAD"))
	files := countLines(gitOr(ctx, work, "diff", "--name-only", base, "HEAD"))
	out := store.RunResult{
		Summary:      summary,
		Branch:       spec.Repo.Branch,
		Commits:      commits,
		FilesChanged: files,
		BaseSHA:      base,
		HeadSHA:      head,
		CostUSD:      costUSD,
	}
	// An earlier run may have committed a design whose preview never started: with nothing left to change,
	// this run previews that commit.
	resumed := commits == 0 && undeliveredCommits(ctx, work, spec) > 0
	if commits > 0 || resumed {
		rep.activity("推送分支")
		if _, err := git(ctx, work, "push", "-q", "--force-with-lease", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
			out.Outcome = "failed"
			out.Summary = fmt.Sprintf("改动已提交但推送失败：%v", err)
			rep.log(out.Summary)
			return out
		}
		out.Pushed = true
	}
	if !ok {
		out.Outcome = "failed"
		out.Summary = firstNonEmptyStr(summary, "设计 bot 没有完成")
		return out
	}
	if resumed {
		rep.log("这次没有新改动，用任务分支上已有的设计提交启动预览")
	} else if commits == 0 {
		out.Outcome = "failed"
		out.Summary = "设计 bot 没有改动仓库里的任何文件"
		rep.log("错误：" + out.Summary)
		return out
	}

	pages, hasPages := readDesignPages(filepath.Join(protoDir, "pages.txt"))
	if !hasPages {
		rep.log("pages.txt 未写或为空，默认截取首页 /")
		pages = []string{"/"}
	}
	shotSpecs := buildDesignScreenshots(pages, recipe.ScreenshotReady)

	previewRecipe := &Recipe{
		Setup:    recipe.Setup,
		Services: []Service{sv},
	}
	release := n.acquireHeavy(ctx, rep, "构建预览")
	defer release()
	env, broken := startEnv(ctx, work, previewRecipe, rep)
	defer env.stop()
	if broken != nil {
		if broken.Output != "" {
			rep.log(broken.Output)
		}
		out.Outcome = "failed"
		out.Summary = firstNonEmptyStr(broken.Summary, "预览服务启动失败")
		out.PreviewFailure = &store.PreviewFailure{Command: broken.Command, Error: broken.FirstError}
		rep.log("错误：" + out.Summary)
		return out
	}
	var shotFailures []string
	out.Screenshots, shotFailures = n.screenshots(ctx, env, spec.RunID, shotSpecs, rep)
	if len(shotFailures) > 0 {
		out.Outcome = "failed"
		out.Summary = strings.Join(shotFailures, "\n")
		return out
	}
	out.DomIssues = n.designDomCheck(ctx, env, shotSpecs, rep)
	env.stop()
	if site := strings.TrimSpace(sv.Site); site != "" {
		rep.activity("上传可点的预览")
		if id, err := n.uploadSite(ctx, spec.RunID, work, site); err != nil {
			rep.log("可点的预览没有上传（只有截图）：" + err.Error())
		} else {
			out.SiteArtifact = id
		}
	}

	if notes, err := os.ReadFile(filepath.Join(protoDir, "notes.md")); err == nil && len(notes) > 0 {
		var nu struct {
			ID string `json:"id"`
		}
		if _, err := n.upload(ctx, spec.RunID, "notes.md", notes, &nu); err == nil {
			out.NotesArtifact = nu.ID
		}
	}
	out.Outcome = "succeeded"
	return out
}

// readDesignPages reads one page path per line from pages.txt, skipping blank lines and duplicates.
func readDesignPages(path string) ([]string, bool) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}
	seen := map[string]bool{}
	var pages []string
	for _, line := range strings.Split(string(raw), "\n") {
		p := strings.TrimSpace(line)
		if p == "" {
			continue
		}
		if strings.HasPrefix(p, "#/") {
			p = "/" + p
		}
		if !seen[p] {
			seen[p] = true
			pages = append(pages, p)
		}
	}
	return pages, len(pages) > 0
}

func buildDesignScreenshots(pages []string, ready map[string]string) []ScreenshotSpec {
	used := map[string]int{}
	specs := make([]ScreenshotSpec, 0, len(pages))
	for _, p := range pages {
		specs = append(specs, ScreenshotSpec{
			Name:          pageScreenshotName(p, used),
			Path:          p,
			Viewports:     []int{375, 1280},
			ReadySelector: strings.TrimSpace(ready[p]),
		})
	}
	return specs
}

func pageScreenshotName(rawPath string, used map[string]int) string {
	s := strings.TrimSpace(rawPath)
	if i := strings.Index(s, "://"); i >= 0 {
		if j := strings.Index(s[i+3:], "/"); j >= 0 {
			s = s[i+3+j:]
		} else {
			s = ""
		}
	}
	var b strings.Builder
	lastDash := true
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
			lastDash = false
		} else if !lastDash {
			b.WriteByte('-')
			lastDash = true
		}
	}
	base := strings.Trim(b.String(), "-")
	if base == "" {
		base = "home"
	}
	if len(base) > 48 {
		base = strings.TrimRight(base[:48], "-")
	}
	used[base]++
	if used[base] > 1 {
		return fmt.Sprintf("%s-%d", base, used[base])
	}
	return base
}

// designDomCheck runs the DOM check (double scrollbars, horizontal overflow) on the pages a design run
// screenshots. It never fails the run: when it cannot run, the design goes on without it.
func (n *Node) designDomCheck(ctx context.Context, env *verifyEnv, specs []ScreenshotSpec, rep *reporter) []string {
	var pages []pageAudit
	for _, sp := range specs {
		vps := sp.Viewports
		if len(vps) == 0 {
			vps = []int{375}
		}
		for _, w := range vps {
			pages = append(pages, pageAudit{Name: firstNonEmptyStr(sp.Name, sp.Path), URL: env.url(firstNonEmptyStr(sp.Path, "/")), Width: w})
		}
	}
	rep.activity("检查双滚动条和横向溢出")
	audits, err := n.auditPages(ctx, env.environ(ctx), pages)
	if err != nil {
		rep.log(err.Error())
		return nil
	}
	issues := domFindings(audits)
	for _, i := range issues {
		rep.log("DOM 检查：" + i)
	}
	return issues
}
