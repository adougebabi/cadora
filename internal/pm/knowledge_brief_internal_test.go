package pm

import (
	"fmt"
	"strings"
	"testing"
	"testing/fstest"

	"cadora/internal/knowledge"
	"cadora/internal/store"
)

// The PM's own rules are listed first, and design notes are what the cap cuts, never a rule.
func TestKnowledgeBriefListsPMRulesFirst(t *testing.T) {
	fsys := fstest.MapFS{
		".cadora/rules/z-orchestration.md": {Data: []byte("---\nroles: [pm]\n---\n# 编排\n\n份额。")},
		".cadora/rules/a-copy.md":          {Data: []byte("---\nroles: [design, dev]\n---\n# 卡片文案\n\n不用我。")},
		".cadora/rules/m-gate.md":          {Data: []byte("---\nroles: [dev]\npaths: [internal/store/devgate.go]\nenforced_by: internal/store/devgate.go\n---\n# 产出检查\n\n没有新提交不进验收。")},
	}
	for i := 0; i < knowledgeListCap+5; i++ {
		fsys[fmt.Sprintf(".cadora/design/t-%03d.md", i)] = &fstest.MapFile{Data: []byte(fmt.Sprintf("# 设计说明 %d\n\n内容。", i))}
	}
	b, err := knowledge.LoadFS(fsys)
	if err != nil || len(b.Issues) > 0 {
		t.Fatal(err, b.Issues)
	}
	got := knowledgeBrief(&store.Knowledge{Base: b})
	orch, copyRule := strings.Index(got, "rule/z-orchestration（给你）"), strings.Index(got, "rule/a-copy：")
	if orch < 0 || copyRule < 0 || orch > copyRule {
		t.Fatalf("PM rule not listed first:\n%s", got)
	}
	if !strings.Contains(got, "rule/m-gate（系统已保证）") {
		t.Errorf("enforced rule not marked:\n%s", got)
	}
	if !strings.Contains(got, "另有 8 份设计说明没列出") {
		t.Errorf("cap should drop design notes and say so:\n%s", got)
	}
}

func TestRuleFrontMatter(t *testing.T) {
	got, err := ruleFrontMatter("rules/inbox.md", "# 收件箱\n\n只追加。", []string{"dev"}, []string{"internal/store/inbox.go"})
	if err != nil {
		t.Fatal(err)
	}
	d, perr := knowledge.Parse(knowledge.RulesDir+"/inbox.md", []byte(got))
	if perr != nil || !d.For("dev") || d.For("design") || len(d.Paths) != 1 || d.Title != "收件箱" {
		t.Fatalf("front matter not usable: %v %+v\n%s", perr, d.Meta, got)
	}
	if _, err := ruleFrontMatter("rules/x.md", "# 甲", nil, nil); err == nil {
		t.Fatal("a rule without roles must be refused")
	}
	if got, _ := ruleFrontMatter("specs/api.md", "# 接口", nil, nil); got != "# 接口" {
		t.Fatal("non-rule knowledge changed")
	}
	if got, _ := ruleFrontMatter(".cadora/rules/y.md", "---\nroles: [pm]\n---\n# 乙", nil, nil); !strings.HasPrefix(got, "---\nroles: [pm]") {
		t.Fatal("existing front matter changed")
	}
}
