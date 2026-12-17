package store

import (
	"strings"
	"testing"
)

// The checkup names rules the code enforces, rules too big for a brief, rules briefs only had room to
// title, and rules no run used; PM-only rules are not judged by reach, and a rule whose change the person
// just turned down is left alone.
func TestRuleCheckup(t *testing.T) {
	f := newRetroFix(t)
	files := map[string]string{
		".cadora/rules/gate.md":     "---\nroles: [dev]\npaths: [internal/store/devgate.go]\nenforced_by: internal/store/devgate.go\n---\n# 产出检查\n\n没有新提交不进验收。\n",
		".cadora/rules/big.md":      "---\nroles: [design]\n---\n# 设计语言\n\n" + strings.Repeat("留白要够。", 700) + "\n",
		".cadora/rules/crowded.md":  "---\nroles: [dev]\n---\n# 证据\n\n截图作为附件交。\n",
		".cadora/rules/unused.md":   "---\nroles: [dev]\npaths: [internal/old/]\n---\n# 旧模块\n\n别动旧模块。\n",
		".cadora/rules/used.md":     "---\nroles: [dev]\n---\n# 提交\n\n提交信息用中文。\n",
		".cadora/rules/pm.md":       "---\nroles: [pm]\n---\n# 派工\n\n槽位按份额分。\n",
		".cadora/rules/declined.md": "---\nroles: [dev]\n---\n# 被拒过\n\n一条他刚拒绝过改动的规则。\n",
	}
	f.exec("INSERT INTO knowledge_snapshots(project_id,sha,files,at,stale) VALUES('demo','c0ffee',?,5,0)", encodeJSON(files))
	f.exec(`INSERT INTO knowledge_proposals(id,project_id,path,content,reason,state,created,reviewed)
		VALUES('K-d1','demo','.cadora/rules/declined.md','# x','规则体检：退休','rejected',?,?)`, f.at(-30), f.at(-20))

	task := f.task("开发", nil, nil, -48)
	record := func(n int, use KnowledgeUse) {
		for i := 0; i < n; i++ {
			id := f.run(task, -40+i, 0.1)
			f.exec("UPDATE runs SET spec=? WHERE id=?", encodeJSON(RunSpec{Knowledge: &use}), id)
		}
	}
	record(RuleCheckupMinRuns-5, KnowledgeUse{Full: []string{".cadora/rules/used.md"}, Listed: []string{".cadora/rules/crowded.md"}})

	got, runs, err := f.s.RuleCheckup("demo", f.at(-24*14), f.at(0))
	if err != nil {
		t.Fatal(err)
	}
	findings := map[string]string{}
	for _, h := range got {
		findings[h.Path] = h.Finding
	}
	// Too few runs to judge reach: only the code and size checks speak.
	if runs != RuleCheckupMinRuns-5 || len(findings) != 2 || findings[".cadora/rules/gate.md"] != RuleEnforced || findings[".cadora/rules/big.md"] != RuleTooBig {
		t.Fatalf("few runs: runs=%d %+v", runs, got)
	}

	record(5, KnowledgeUse{Full: []string{".cadora/rules/used.md"}, Listed: []string{".cadora/rules/crowded.md"}})
	got, runs, err = f.s.RuleCheckup("demo", f.at(-24*14), f.at(0))
	if err != nil {
		t.Fatal(err)
	}
	findings = map[string]string{}
	for _, h := range got {
		findings[h.Path] = h.Finding
	}
	want := map[string]string{
		".cadora/rules/gate.md":    RuleEnforced,
		".cadora/rules/big.md":     RuleTooBig,
		".cadora/rules/crowded.md": RuleCrowdedOut,
		".cadora/rules/unused.md":  RuleUnused,
	}
	if runs != RuleCheckupMinRuns || len(findings) != len(want) {
		t.Fatalf("runs=%d findings=%+v", runs, got)
	}
	for p, w := range want {
		if findings[p] != w {
			t.Errorf("%s: %q, want %q", p, findings[p], w)
		}
	}
	if got[0].Finding != RuleEnforced || got[len(got)-1].Finding != RuleUnused {
		t.Errorf("order: %+v", got)
	}
}
