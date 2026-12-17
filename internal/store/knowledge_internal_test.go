package store

import (
	"strings"
	"testing"
	"testing/fstest"

	"cadora/internal/knowledge"
)

func TestKnowledgeSection(t *testing.T) {
	fsys := fstest.MapFS{
		".cadora/rules/a.md":   {Data: []byte("# 规则甲\n\n不要用 alert。")},
		".cadora/specs/api.md": {Data: []byte("---\npaths: [server/]\n---\n# 接口\n\n返回 JSON。")},
		".cadora/specs/all.md": {Data: []byte("# 通用\n\n用中文提交信息。")},
		".cadora/design/ui.md": {Data: []byte("# 设计规范\n\n主色是靛蓝。")},
		".cadora/specs/old.md": {Data: []byte("---\nsuperseded_by: spec/all\n---\n# 旧\n\n作废。")},
	}
	b, err := knowledge.LoadFS(fsys)
	if err != nil {
		t.Fatal(err)
	}
	dev := sectionText(b, []string{"web/"}, "dev")
	for _, want := range []string{"不要用 alert", "用中文提交信息", "设计规范（.cadora/design/ui.md）"} {
		if !strings.Contains(dev, want) {
			t.Errorf("dev section misses %q:\n%s", want, dev)
		}
	}
	if strings.Contains(dev, "### 设计规范") {
		t.Errorf("dev runs get the design spec by title only:\n%s", dev)
	}
	if strings.Contains(dev, "返回 JSON") || strings.Contains(dev, "作废") {
		t.Errorf("dev section has unrelated or superseded specs:\n%s", dev)
	}
	if server := sectionText(b, []string{"server/main.go"}, "dev"); !strings.Contains(server, "返回 JSON") {
		t.Errorf("matching spec missing:\n%s", server)
	}
	if strings.Index(dev, "不要用 alert") > strings.Index(dev, "用中文提交信息") {
		t.Error("rules come first")
	}
}

// Rules reach a brief by who they are for and what the task changes, not by file name.
func TestKnowledgeSectionPicksRulesByRoleAndArea(t *testing.T) {
	fsys := fstest.MapFS{
		".cadora/rules/a-pm.md":     {Data: []byte("---\nroles: [pm]\n---\n# 派工\n\n槽位按份额分。")},
		".cadora/rules/b-design.md": {Data: []byte("---\nroles: [design]\n---\n# 动效\n\n交逐帧条带。")},
		".cadora/rules/c-dev.md":    {Data: []byte("---\nroles: [dev, design]\n---\n# 证据\n\n截图作为附件交。")},
		".cadora/rules/d-inbox.md":  {Data: []byte("---\nroles: [dev]\npaths: [internal/store/inbox.go]\n---\n# 收件箱\n\n只追加自己的提醒。")},
		".cadora/rules/e-gate.md":   {Data: []byte("---\nroles: [dev]\npaths: [internal/store/devgate.go]\nenforced_by: internal/store/devgate.go\n---\n# 产出检查\n\n没有新提交不进验收。")},
		".cadora/rules/f-all.md":    {Data: []byte("# 通用\n\n提交信息用中文。")},
		".cadora/design/ui-spec.md": {Data: []byte("# 设计规范\n\n主色是靛蓝。")},
		".cadora/rules/g-web.md":    {Data: []byte("---\npaths: [web/src/]\n---\n# 滚动\n\n一个页面一个滚动条。")},
	}
	b, err := knowledge.LoadFS(fsys)
	if err != nil || len(b.Issues) > 0 {
		t.Fatal(err, b.Issues)
	}
	has := func(s, want string) bool { return strings.Contains(s, want) }

	dev := sectionText(b, []string{"internal/store/inbox.go"}, "dev")
	for _, want := range []string{"截图作为附件交", "只追加自己的提醒", "提交信息用中文"} {
		if !has(dev, want) {
			t.Errorf("dev brief misses %q:\n%s", want, dev)
		}
	}
	for _, unwanted := range []string{"槽位按份额分", "交逐帧条带", "没有新提交不进验收", "一个页面一个滚动条"} {
		if has(dev, unwanted) {
			t.Errorf("dev brief carries %q (other role, other area, or enforced by code):\n%s", unwanted, dev)
		}
	}
	if strings.Index(dev, "只追加自己的提醒") > strings.Index(dev, "截图作为附件交") {
		t.Error("a rule about the changed file comes before role rules")
	}

	// Changing the code that enforces a rule brings the rule back: it is that code's spec.
	if gate := sectionText(b, []string{"internal/store/devgate.go"}, "dev"); !has(gate, "没有新提交不进验收") {
		t.Errorf("enforced rule missing while its code changes:\n%s", gate)
	}

	design := sectionText(b, []string{"web/src/pages/task.tsx"}, "design")
	for _, want := range []string{"交逐帧条带", "截图作为附件交", "主色是靛蓝", "一个页面一个滚动条"} {
		if !has(design, want) {
			t.Errorf("design brief misses %q:\n%s", want, design)
		}
	}
	if has(design, "槽位按份额分") || has(design, "只追加自己的提醒") {
		t.Errorf("design brief carries PM or unrelated rules:\n%s", design)
	}

	// No change areas to judge by: area rules are listed by title at most, after everything else.
	if plan := sectionText(b, nil, "plan"); has(plan, "槽位按份额分") || strings.Index(plan, "滚动") >= 0 && strings.Index(plan, "滚动") < strings.Index(plan, "提交信息用中文") {
		t.Errorf("plan brief order wrong:\n%s", plan)
	}
}

func TestDesignNotesProposal(t *testing.T) {
	notes := "按卡片列表做。\n\n## 设计规范更新\n- 卡片圆角 12px\n- 主按钮在右下\n\n## 其他\n无"
	got := designNotesProposal(notes)
	if got != "- 卡片圆角 12px\n- 主按钮在右下" {
		t.Fatalf("got %q", got)
	}
	if designNotesProposal("只有思路") != "" {
		t.Fatal("no section, no proposal")
	}
}

func sectionText(b *knowledge.Base, areas []string, role string) string {
	s, _ := knowledgeSection(b, areas, role)
	return s
}
