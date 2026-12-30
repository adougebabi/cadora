package pm

import (
	"slices"
	"strings"
	"testing"
)

// The case the person kept running into: "改进设置页的通知区，后端也要配合" became a backend task and a
// frontend task with design off, created directly, so no prototype was made first. Now create_tasks refuses
// the UI task without design, propose_tasks turns design on for it (not for the backend one), and the built
// tasks put a design task in front of the UI work only.
func TestUIAndBackendRequestGetsADesign(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	args := map[string]any{"title": "通知设置改版", "journey": map[string]any{"text": "打开设置 → 关掉邮件通知 → 刷新后仍是关的"}, "tasks": []map[string]any{
		{"title": "通知偏好接口", "brief": "加接口", "criteria": []string{"当保存偏好时，应持久化"}, "module": "api", "deps": []string{}, "areas": []string{"internal/api/notify.go"}, "labels": []string{"优化"}},
		{"title": "设置页通知区改版", "brief": "改界面", "criteria": []string{"当打开设置页时，应看到分组的通知开关"}, "module": "web", "deps": []string{"通知偏好接口"}, "areas": []string{"web/src/pages/settings.tsx"}, "labels": []string{"优化"}},
	}}
	res := call(t, tl, "create_tasks", args)
	msg, _ := res["error"].(string)
	if !strings.Contains(msg, "「设置页通知区改版」") || strings.Contains(msg, "「通知偏好接口」") || !strings.Contains(msg, "design=true") {
		t.Fatalf("create_tasks should refuse the UI task without design: %v", res)
	}
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("tasks created anyway: %+v", tasks)
	}

	args["summary"] = "先加接口，再改设置页"
	for _, x := range args["tasks"].([]map[string]any) {
		x["side"] = map[bool]string{true: "前端", false: "后端"}[strings.HasPrefix(x["areas"].([]string)[0], "web/")]
	}
	res = call(t, tl, "propose_tasks", args)
	if res["error"] != nil {
		t.Fatalf("propose_tasks: %v", res)
	}
	if added, _ := res["designAdded"].([]any); len(added) != 1 || added[0] != "设置页通知区改版" {
		t.Fatalf("designAdded = %v", res["designAdded"])
	}
	if out, _ := tl.run("confirm_draft", "{}"); strings.Contains(out, `"error"`) {
		t.Fatalf("confirm_draft: %s", out)
	}
	tasks, _ := st.Tasks("demo")
	var design string
	for _, x := range tasks {
		if x.Kind == "design" {
			design = x.ID
		}
	}
	if design == "" {
		t.Fatalf("no design task: %+v", tasks)
	}
	for _, x := range tasks {
		switch x.Title {
		case "设置页通知区改版":
			if !slices.Contains(x.Deps, design) {
				t.Fatalf("UI task does not wait for the design: %v", x.Deps)
			}
		case "通知偏好接口":
			if slices.Contains(x.Deps, design) {
				t.Fatalf("backend task waits for the design: %v", x.Deps)
			}
		}
	}
}

// Bug fixes, an explicit no_design_reason, backend-only work and a project without the design stage pass.
func TestDesignGateLetsThrough(t *testing.T) {
	cases := []designFields{
		{Title: "设置页按钮点了没反应", Areas: []string{"web/src/pages/settings.tsx"}, Labels: []string{"bug"}},
		{Title: "改文案", Areas: []string{"web/src/i18n.ts"}, NoDesignReason: "只改文案"},
		{Title: "导出接口", Areas: []string{"internal/api/export.go"}},
		{Title: "嵌入前端资源", Areas: []string{"internal/webui/webui.go"}},
		{Title: "清理日志", Platform: "none", Areas: []string{"web/src/lib/log.ts"}},
		{Title: "设置页", Areas: []string{"web/src/pages/settings.tsx"}, DesignTask: "T-9"},
	}
	for _, x := range cases {
		if wantsDesign(x) {
			t.Errorf("%s: wants design", x.Title)
		}
	}
	for _, x := range []designFields{
		{Title: "设置页通知区改版", Areas: []string{"web/src/pages/settings.tsx"}},
		{Title: "新增收藏页面"},
		{Title: "收藏夹", Side: "前端"},
		{Title: "收藏夹", Platform: "mobile", Areas: []string{"src/favorites"}},
	} {
		if !wantsDesign(x) {
			t.Errorf("%s: should want design", x.Title)
		}
	}
}
