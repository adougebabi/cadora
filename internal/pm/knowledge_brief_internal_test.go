package pm

import (
	"fmt"
	"strings"
	"testing"
	"testing/fstest"

	"cadora/internal/knowledge"
	"cadora/internal/store"
)

// The PM's own rules are listed first; per-task design notes are not listed at all.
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
	if strings.Contains(got, "design/t-") {
		t.Errorf("per-task design notes are not listed:\n%s", got)
	}
}

func TestRuleFile(t *testing.T) {
	base, err := knowledge.LoadFS(fstest.MapFS{
		".cadora/rules/mig.md": {Data: []byte("---\nroles: [dev]\ndomain: db/migration\nassert: 已发布的迁移文件内容不变\ncheck: scripts/check-migrations.sh\norigin: [T-1]\n---\n# 迁移只新增\n\n要改结构就新增迁移。")},
		".cadora/rules/old.md": {Data: []byte("---\nroles: [dev]\n---\n# 旧规则\n\n旧写法。")},
	})
	if err != nil || len(base.Issues) > 0 {
		t.Fatal(err, base.Issues)
	}
	ok := ruleInput{Roles: []string{"dev"}, Paths: []string{"internal/store/inbox.go"}, Domain: "backend/structure",
		Assert: "inbox.go 不包含额度判定逻辑", Judgment: "读 diff 判断", TaskID: "t-9"}

	// A well-formed new rule in a domain nobody filed under yet.
	got, err := ruleFile("rules/inbox.md", "# 收件箱\n\n只追加。", ok, base)
	if err != nil {
		t.Fatal(err)
	}
	d, perr := knowledge.Parse(knowledge.RulesDir+"/inbox.md", []byte(got))
	if perr != nil || !d.For("dev") || d.Domain != "backend/structure" || d.Judgment == "" || len(d.Origin) != 1 || d.Origin[0] != "T-9" || d.Title != "收件箱" {
		t.Fatalf("file not usable: %v %+v\n%s", perr, d.Meta, got)
	}

	// Shape problems come back in words.
	for name, in := range map[string]ruleInput{
		"no roles":     {Domain: "backend/structure", Assert: "x", Check: "todo"},
		"no domain":    {Roles: []string{"dev"}, Assert: "x", Check: "todo"},
		"bad area":     {Roles: []string{"dev"}, Domain: "frontend/x", Assert: "x", Check: "todo"},
		"no assert":    {Roles: []string{"dev"}, Domain: "backend/structure", Check: "todo"},
		"no check":     {Roles: []string{"dev"}, Domain: "backend/structure", Assert: "x"},
		"both":         {Roles: []string{"dev"}, Domain: "backend/structure", Assert: "x", Check: "todo", Judgment: "y"},
		"fixed pixels": {Roles: []string{"dev"}, Domain: "web/layout", Assert: "顶栏高度为 48px", Check: "todo"},
	} {
		if _, err := ruleFile("rules/n.md", "# 新\n\n做法。", in, base); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	bounded := ruleInput{Roles: []string{"dev"}, Domain: "web/layout", Assert: "手机顶栏高度 ≤ 48px", Check: "scripts/top.sh"}
	if _, err := ruleFile("rules/top.md", "# 顶栏\n\n用 token。", bounded, base); err != nil {
		t.Errorf("a bound is fine: %v", err)
	}

	// A new rule in a domain that has rules: look at them first.
	mig := ruleInput{Roles: []string{"dev"}, Domain: "db/migration", Assert: "迁移可以重复执行", Check: "scripts/again.sh"}
	if _, err := ruleFile("rules/again.md", "# 幂等\n\n先判断再建。", mig, base); err == nil || !strings.Contains(err.Error(), "rule/mig") {
		t.Fatalf("same-domain rules not shown: %v", err)
	}
	mig.Nearest = []string{"rule/mig"}
	if _, err := ruleFile("rules/again.md", "# 幂等\n\n先判断再建。", mig, base); err != nil {
		t.Fatalf("looked at the neighbours, still refused: %v", err)
	}

	// A lesson does not end as a rule nobody checks, and the rules have a limit; changing one is always possible.
	mig.Check = "todo"
	if _, err := ruleFile("rules/again.md", "# 幂等\n\n先判断再建。", mig, base); err == nil {
		t.Error("a new rule without a check was accepted")
	}
	mig.Check = "scripts/again.sh"
	files := fstest.MapFS{}
	for i := range rulesMax {
		files[fmt.Sprintf(".cadora/rules/r%d.md", i)] = &fstest.MapFile{Data: []byte("---\nroles: [dev]\ndomain: ops/release\nassert: 断言\ncheck: x.sh\n---\n# 规则\n\n做法。")}
	}
	full, err := knowledge.LoadFS(files)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ruleFile("rules/again.md", "# 幂等\n\n先判断再建。", mig, full); err == nil || !strings.Contains(err.Error(), "上限") {
		t.Errorf("one more rule over the limit: %v", err)
	}
	if _, err := ruleFile("rules/r1.md", "# 规则\n\n换个说法。", ruleInput{}, full); err != nil {
		t.Errorf("at the limit a rule can still change: %v", err)
	}
	if !ruleSettled("rules/r1.md", full) || ruleSettled("rules/again.md", full) || ruleSettled("specs/api.md", full) {
		t.Error("only changes to existing rules settle without the person")
	}

	// Changing a rule keeps what is not restated and adds the task to its origin.
	got, err = ruleFile("rules/mig.md", "# 迁移只新增\n\n要改结构就新增迁移；冲突时保留目标分支的版本。", ruleInput{TaskID: "T-7"}, base)
	if err != nil {
		t.Fatal(err)
	}
	d, _ = knowledge.Parse(knowledge.RulesDir+"/mig.md", []byte(got))
	if d.Check != "scripts/check-migrations.sh" || d.Domain != "db/migration" || strings.Join(d.Origin, ",") != "T-1,T-7" {
		t.Fatalf("amend lost fields: %+v", d.Meta)
	}

	// An old-style rule can be retired without rewriting it, but not changed without the new shape.
	if _, err := ruleFile("rules/old.md", "# 旧规则\n\n改一个字。", ruleInput{}, base); err == nil {
		t.Error("changing an old rule must bring it into shape")
	}
	if got, err := ruleFile("rules/old.md", "# 旧规则\n\n由代码保证，退休。", ruleInput{Status: "retired"}, base); err != nil || !strings.Contains(got, "status: retired") {
		t.Errorf("retire: %v\n%s", err, got)
	}

	if got, _ := ruleFile("specs/api.md", "# 接口", ruleInput{}, base); got != "# 接口" {
		t.Fatal("non-rule knowledge changed")
	}
}
