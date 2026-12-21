package store

import (
	"fmt"
	"slices"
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

// Every rule that applies reaches the brief as its assertion, however many there are: the budget limits
// full text only. Per-task design notes stay out.
func TestKnowledgeSectionMapsEveryRule(t *testing.T) {
	fsys := fstest.MapFS{
		".cadora/design/t-12.md":    {Data: []byte("# 第 12 号任务的设计说明\n\n按钮放右边。")},
		".cadora/design/ui-spec.md": {Data: []byte("# 设计规范\n\n主色是靛蓝。")},
	}
	for i := 0; i < 30; i++ {
		fsys[fmt.Sprintf(".cadora/rules/w%02d.md", i)] = &fstest.MapFile{Data: []byte(fmt.Sprintf(
			"---\nroles: [dev]\npaths: [web/src/]\ndomain: web/layout\nassert: 断言%02d：页面没有横向溢出\ncheck: todo\n---\n# 规则 %02d\n\n%s", i, i, strings.Repeat("做法。", 120)))}
	}
	b, err := knowledge.LoadFS(fsys)
	if err != nil || len(b.Issues) > 0 {
		t.Fatal(err, b.Issues)
	}
	s, use := knowledgeSection(b, []string{"web/src/pages/a.tsx"}, "dev")
	for i := 0; i < 30; i++ {
		if !strings.Contains(s, fmt.Sprintf("rule/w%02d：断言%02d", i, i)) {
			t.Fatalf("rule w%02d missing from the map:\n%s", i, s)
		}
	}
	if len(use.Full) == 0 || len(use.Full) == 30 || len(use.Full)+len(use.Listed) != 31 {
		t.Errorf("budget should cut full text only: full=%d listed=%d", len(use.Full), len(use.Listed))
	}
	if strings.Contains(s, "第 12 号任务") || slices.Contains(use.Listed, ".cadora/design/t-12.md") {
		t.Errorf("per-task design note in the brief:\n%s", s)
	}
}
