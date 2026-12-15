package space

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/store"
)

// Site audit (docs/cadora-direction.md, B4-2 and B5): once a day a space opens the project's main pages, as
// listed under audit: in the verification recipe, on the target branch's preview, at three widths. It runs
// the DOM check on each and reads the computed style of the parts to compare across pages (the page header,
// say). The control plane compares and tells the person what is new (store.SaveSiteAudit). No model.

var siteAuditWidths = []int{375, 768, 1280}

func (n *Node) siteAudit(parent context.Context, w store.SiteAuditWant) {
	ctx, cancel := context.WithTimeout(parent, 20*time.Minute)
	defer cancel()
	report := n.runSiteAudit(ctx, w)
	if _, err := n.call(ctx, "POST", "/projects/"+w.ProjectID+"/site-audit", report, nil); err != nil {
		n.Log.Printf("site audit %s: %v", w.ProjectID, err)
	}
}

func (n *Node) runSiteAudit(ctx context.Context, w store.SiteAuditWant) store.SiteAuditReport {
	rep := newReporter(n, "", func() {}) // nothing reads it: the report carries what matters
	failed := func(format string, args ...any) store.SiteAuditReport {
		return store.SiteAuditReport{Error: fmt.Sprintf(format, args...)}
	}
	cache, err := n.cache(ctx, w.Repo, nil)
	if err != nil {
		return failed("拉取仓库失败：%v", err)
	}
	head, err := git(ctx, cache, "rev-parse", "--verify", "refs/remotes/origin/"+w.Target+"^{commit}")
	if err != nil {
		return failed("目标分支 %s 不可用", w.Target)
	}
	head = strings.TrimSpace(head)
	work := filepath.Join(n.Dir, "space", "work", "audit-"+safeName(w.ProjectID))
	lock := n.repoLock(cache)
	lock.Lock()
	os.RemoveAll(work)
	git(ctx, cache, "worktree", "prune")
	_, err = git(ctx, cache, "worktree", "add", "-q", "-f", "--detach", work, head)
	lock.Unlock()
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	defer func() {
		lock.Lock()
		defer lock.Unlock()
		os.RemoveAll(work)
		git(context.WithoutCancel(ctx), cache, "worktree", "prune")
	}()
	recipe, ok, err := loadRecipe(ctx, work, w.Target)
	if err != nil {
		return failed("读取验收配方失败：%v", err)
	}
	if !ok || recipe.Audit == nil || len(recipe.Audit.Pages) == 0 {
		return store.SiteAuditReport{Head: head, Skipped: "验收配方里没有 audit 配置"}
	}
	cfg := recipe.Audit
	var sv *Service
	for i := range recipe.Services {
		s := &recipe.Services[i]
		if strings.TrimSpace(s.Start) != "" && (cfg.Service == "" || s.Name == cfg.Service) {
			sv = s
			break
		}
	}
	if sv == nil {
		return failed("配方里没有可以启动的服务 %s", cfg.Service)
	}
	env, broken := startEnv(ctx, work, &Recipe{Setup: recipe.Setup, Services: []Service{*sv}}, rep)
	defer env.stop()
	if broken != nil {
		return failed("预览服务没有起来：%s", firstNonEmptyStr(broken.Summary, broken.Output))
	}
	var pages []store.SiteAuditPage
	var in []pageAudit
	for _, p := range cfg.Pages {
		widths := p.Viewports
		if len(widths) == 0 {
			widths = siteAuditWidths
		}
		for _, wd := range widths {
			in = append(in, pageAudit{Name: firstNonEmptyStr(p.Name, p.Path), URL: env.url(firstNonEmptyStr(p.Path, "/")), Width: wd, Parts: cfg.Parts})
		}
	}
	audits, err := n.auditPages(ctx, env.environ(ctx), in)
	if err != nil {
		return failed("%v", err)
	}
	for _, a := range audits {
		p := store.SiteAuditPage{Name: a.Name, Width: a.Width, Styles: a.Styles}
		if a.Audit != nil {
			p.Checked = true
			p.Nested, p.OverflowX = a.Audit.Nested, a.Audit.OverflowX
		}
		pages = append(pages, p)
	}
	return store.SiteAuditReport{Head: head, Reference: cfg.Reference, Pages: pages}
}
