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
}

//go:embed capture.cjs
var captureScript []byte

func visualBrief(dir, criteria string) string {
	return fmt.Sprintf(`
## 界面取证（独立于标准判断）
检查 diff 和全部标准，逐一列出受影响的页面、组件、交互状态，包括脚本已覆盖的位置。只为上面要求判断的标准写 criteria，没有则写 []。
%s
在 %s 下用一个 Node 脚本运行 Playwright（可从工作区 web/node_modules 加载），逐处调用：
const capture = require('./capture.cjs')
await capture({page:'实际路由，含开头 /、查询串和 hash，不含域名',component:'组件名称',state:'可见状态',fix:true,compare:true}, async ({width,before}) => {
  // 每次新建 page，viewport.width 用 width，高度按设备设置。返回后自动关页。
  // 打开对应版本，操作到指定状态，断言变化可见，返回具体改动元素的 Playwright Locator。定位失败抛出中文原因。
})
- UI 修复 fix=true，自动截 390、500、768、1280、1440 五档前后对比；其他界面 fix=false 截 375、768、1280。有前后对比就 compare=true。
- before=false 只用本次验收服务 BASE_URL 或 BASE_URL_PREVIEW。before=true 用 git archive "$VISUAL_BASE" 导出到输出目录，按同一配方构建，在独立本地端口预览同一位置和状态。不要切分支或改动验收服务。完成后关闭自己启动的预览。
- 每处都调用，包括无法复现的位置。打开图片确认能看出改动，不可用默认页、加载占位、其他任务或已有图片。截图由 capture.cjs 自动记录，不写进 verdict.json。
`, criteria, dir)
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
			widths = []int{390, 500, 768, 1280, 1440}
		}
		phases := []bool{false}
		if t.Compare || t.Fix {
			phases = []bool{true, false}
		}
		var missing []string
		for _, w := range widths {
			for _, before := range phases {
				phase, rev := "改动后", head
				if before {
					phase, rev = "改动前", base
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
					shots = append(shots, model.Screenshot{Name: label + " · " + phase, Viewport: w, Path: t.Page, ArtifactID: up.ID})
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
