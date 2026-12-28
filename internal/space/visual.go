package space

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func visualChange(files string) bool {
	for _, file := range strings.Split(files, "\n") {
		switch strings.ToLower(filepath.Ext(file)) {
		case ".tsx", ".jsx", ".vue", ".svelte", ".css", ".less", ".scss", ".html", ".svg", ".dart", ".swift", ".astro", ".htm", ".sass", ".tmpl", ".hbs", ".ejs", ".js", ".mjs", ".ts":
			return true
		case ".png", ".webp", ".jpg", ".jpeg", ".json":
			if strings.HasPrefix(file, "web/") || strings.Contains(file, "src/") {
				return true
			}
		}
	}
	return false
}

type visualTarget struct {
	Page, Component, State string
	Fix, Compare           bool
	Images                 []visualImage
	Error                  string
}

type visualImage struct {
	Width               int
	Before              bool
	File, Revision, URL string
	Audit               *domAudit
}

// domAudit is capture.cjs's DOM check of one screenshot.
type domAudit struct {
	OverflowX int      `json:"overflowX"`
	Nested    []string `json:"nested"`
}

// domOverflowSlack: a page this many pixels wider than the viewport is still fine (rounding, borders).
const domOverflowSlack = 4

// domCheck is the "ui-dom" check (no model): double scrollbars or a page wider than the viewport that the
// change brought in, found by comparing each screenshot's DOM check with the same place before the change.
// What was already there before is a baseline failure (recorded, not this change's fault); a place shot
// only after the change cannot tell and is skipped. nil when no screenshot carried a DOM check.
func domCheck(targets []visualTarget) *flow.CheckResult {
	var added, existing, unknown []string
	seen := false
	for _, t := range targets {
		for _, after := range t.Images {
			if after.Before || after.Audit == nil {
				continue
			}
			seen = true
			var before *domAudit
			for _, im := range t.Images {
				if im.Before && im.Width == after.Width && im.Audit != nil {
					before = im.Audit
				}
			}
			where := fmt.Sprintf("%s %dpx", t.Page, after.Width)
			var found []string
			if len(after.Audit.Nested) > 0 {
				found = append(found, "双滚动条（"+strings.Join(after.Audit.Nested, "；")+"）")
			}
			if after.Audit.OverflowX > domOverflowSlack {
				found = append(found, fmt.Sprintf("页面横向溢出 %dpx", after.Audit.OverflowX))
			}
			if len(found) == 0 {
				continue
			}
			switch {
			case before == nil:
				unknown = append(unknown, where+" "+strings.Join(found, "、"))
			case len(after.Audit.Nested) > len(before.Nested) || (after.Audit.OverflowX > domOverflowSlack && before.OverflowX <= domOverflowSlack):
				added = append(added, where+" "+strings.Join(found, "、"))
			default:
				existing = append(existing, where+" "+strings.Join(found, "、"))
			}
		}
	}
	if !seen {
		return nil
	}
	r := &flow.CheckResult{ID: "ui-dom", Status: "pass", Summary: "改动后没有新出现双滚动条或页面横向溢出"}
	switch {
	case len(added) > 0:
		r.Status = "fail"
		r.Summary = "改动后新出现：" + strings.Join(added, "；")
		r.Output = r.Summary + "\n修法：页面的纵向滚动交给布局的 <main>，页面和区块不要再各自 overflow-y-auto；横向内容收在自己的容器里。确实需要局部滚动的容器加 data-scroll-ok。"
	case len(existing) > 0:
		r.Status = "baseline_fail"
		r.Summary = "改动前就有：" + strings.Join(existing, "；")
	case len(unknown) > 0:
		r.Status = "skip"
		r.Summary = "只有改动后的截图，分不清是不是这次带来的：" + strings.Join(unknown, "；")
	}
	r.Summary = truncateStr(r.Summary, 600)
	return r
}

//go:embed capture.cjs
var captureScript []byte

const beforeUnavailableEnv = "VISUAL_BEFORE_UNAVAILABLE"

func visualBrief(dir, criteria string, prebuilt, beforeUnavailable bool) string {
	var beforeLine string
	switch {
	case beforeUnavailable:
		beforeLine = `- 改动前预览准备失败，空间已记录环境问题。capture 会继续截改动后，保留原本的 fix、compare 参数。依赖改动前证据的标准填 unverified，cause 填 env。`
	case prebuilt:
		beforeLine = `- before=true 用 $` + beforeURLEnv + `：空间已经按同一配方把目标分支（$VISUAL_BASE）构建好并在本地端口提供，路由、查询串和 hash 与改动后一样，直接打开同一位置和状态。不要切分支或改动验收服务。`
	default:
		beforeLine = `- before=true 用 git archive "$VISUAL_BASE" 导出到输出目录，按同一配方构建，在独立本地端口预览同一位置和状态。用 pnpm 安装依赖时先在导出目录创建临时 store 和可写 XDG_RUNTIME_DIR，显式传 --store-dir，结束后清理。权限、store 锁或网络超时导致失败时，依赖基线的标准填 unverified，cause 填 env，reason 写原始报错。不要切分支或改动验收服务。完成后关闭自己启动的预览。`
	}
	return fmt.Sprintf(`
## 界面取证（独立于标准判断）
检查 diff 和全部标准，逐一列出受影响的页面、组件、交互状态，包括脚本已覆盖的位置。只为上面要求判断的标准写 criteria，没有则写 []。
%s
在 %s 下用一个 Node 脚本运行 Playwright，浏览器只用同目录 browser.cjs 启动的空间自带 Chromium；逐处调用：
const launch = require('./browser.cjs'); const browser = await launch()
const capture = require('./capture.cjs')
await capture({page:'实际路由，含开头 /、查询串和 hash，不含域名',component:'组件名称',state:'可见状态',fix:true,compare:true}, async ({width,before}) => {
  // 每次新建 page，viewport.width 用 width，高度按设备设置。返回后自动关页。
  // 打开对应版本，操作到指定状态，断言变化可见，返回具体改动元素的 Playwright Locator。定位失败抛出中文原因。
})
- UI 修复 fix=true，自动截 390、500、768、1024、1280、1440 六档前后对比；其他界面 fix=false 截 375、768、1280。有前后对比就 compare=true。
- before=false 只用本次验收服务 BASE_URL 或 BASE_URL_PREVIEW。
%s
- 每处都调用，包括无法复现的位置。打开图片确认能看出改动，不可用默认页、加载占位、其他任务或已有图片。截图由 capture.cjs 自动记录，不写进 verdict.json。
`, criteria, dir, beforeLine)
}

func readTargets(dir string) []visualTarget {
	raw, err := os.ReadFile(filepath.Join(dir, "screenshots.json"))
	var targets []visualTarget
	if err != nil || len(raw) > 1<<20 || json.Unmarshal(raw, &targets) != nil {
		return nil
	}
	return targets
}

func (n *Node) visualEvidence(ctx context.Context, run, dir, head, base string, vars map[string]string, targets []visualTarget) ([]model.Screenshot, string) {
	var shots []model.Screenshot
	var issues []string
	for i, t := range targets {
		label := strings.TrimSpace(t.Component + " · " + t.State)
		if strings.TrimSpace(t.Page) == "" || strings.TrimSpace(t.Component) == "" || strings.TrimSpace(t.State) == "" {
			issues = append(issues, "未截到改动位置")
			continue
		}
		label = t.Page + " · " + label
		widths := []int{375, 768, 1280}
		if t.Fix {
			widths = []int{390, 500, 768, 1024, 1280, 1440}
		}
		phases := []bool{false}
		if t.Compare || t.Fix {
			phases = []bool{true, false}
		}
		var missing []string
		for _, w := range widths {
			for _, before := range phases {
				if before && vars[beforeUnavailableEnv] == "1" {
					continue
				}
				phase, rev := "改动后", head
				comparison := "after"
				if before {
					phase, rev = "改动前", base
					comparison = "before"
				}
				found := false
				for _, im := range t.Images {
					if im.Width != w || im.Before != before || rev == "" || im.Revision != rev {
						continue
					}
					if !visualURL(im.URL, t.Page, before, vars) {
						continue
					}
					data := visualPNG(dir, im.File, w)
					if data == nil {
						continue
					}
					var up struct {
						ID string `json:"id"`
					}
					name := fmt.Sprintf("visual-%d-%d-%t.png", i, w, before)
					if _, err := n.upload(ctx, run, name, data, &up); err != nil || up.ID == "" {
						continue
					}
					shots = append(shots, model.Screenshot{Name: label + " · " + phase, Viewport: w, Path: t.Page, ArtifactID: up.ID, Comparison: comparison})
					found = true
					break
				}
				if !found {
					missing = append(missing, fmt.Sprint(w)+"px "+phase)
				}
			}
		}
		if len(missing) > 0 || t.Error != "" {
			issues = append(issues, strings.TrimSpace(label+" 未截到改动位置 "+strings.Join(missing, "、")+" "+truncateStr(t.Error, 160)))
		}
	}
	return shots, strings.Join(issues, "；")
}

func visualPNG(dir, file string, width int) []byte {
	if !filepath.IsLocal(file) || !strings.HasPrefix(filepath.Clean(file), "evidence/") {
		return nil
	}
	path := filepath.Join(dir, file)
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || resolved != path {
		return nil
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > store.MaxArtifactBytes {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width != width || cfg.Height > 4096 {
		return nil
	}
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		return nil
	}
	return data
}

func visualURL(raw, page string, before bool, vars map[string]string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Host == "" || raw != u.Scheme+"://"+u.Host+page || !strings.HasPrefix(page, "/") {
		return false
	}
	for key, v := range vars {
		if !strings.HasPrefix(key, "BASE_URL") {
			continue
		}
		if strings.TrimSuffix(v, "/") == u.Scheme+"://"+u.Host {
			return !before
		}
		// A localhost alias of the current service cannot be a baseline.
		if service, err := url.Parse(v); before && err == nil && service.Port() == u.Port() {
			return false
		}
	}
	return before && u.Scheme == "http" && u.Port() != "" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost")
}
