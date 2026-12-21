package knowledge

import (
	"strings"
	"testing"
)

func TestRuleProblems(t *testing.T) {
	good := Doc{Meta: Meta{Domain: "web/layout", Assert: "≤768px 视口下，可点击元素的命中区域 ≥ 44×44px", Check: CheckTodo}, Body: "做法。"}
	if p := RuleProblems(good); len(p) != 0 {
		t.Fatalf("good rule refused: %v", p)
	}
	cases := map[string]func(d *Doc){
		"no domain":     func(d *Doc) { d.Domain = "" },
		"unknown area":  func(d *Doc) { d.Domain = "frontend/layout" },
		"no assert":     func(d *Doc) { d.Assert = " " },
		"fixed px":      func(d *Doc) { d.Assert = "顶栏高度为 48px" },
		"no check":      func(d *Doc) { d.Check = "" },
		"both":          func(d *Doc) { d.Judgment = "看图" },
		"body too long": func(d *Doc) { d.Body = strings.Repeat("长", ruleBodyMax+1) },
	}
	for name, change := range cases {
		d := good
		change(&d)
		if len(RuleProblems(d)) == 0 {
			t.Errorf("%s: accepted", name)
		}
	}
	// A pixel value is fine as a bound, and outside web/ it is not judged.
	for _, a := range []string{"手机顶栏高度 ≤ 48px", "热区不小于 44px"} {
		d := good
		d.Assert = a
		if p := RuleProblems(d); len(p) != 0 {
			t.Errorf("%q refused: %v", a, p)
		}
	}
}

func TestRuleLineAndDesignNotes(t *testing.T) {
	d := Doc{Path: RulesDir + "/x.md", Meta: Meta{ID: "rule/x", Kind: KindCorrection, Domain: "db/migration", Assert: "已发布的迁移\n不改", Check: "scripts/check-migrations.sh"}}
	if got := d.Line(); got != "- rule/x：已发布的迁移 不改（检查：scripts/check-migrations.sh）" {
		t.Errorf("line = %q", got)
	}
	for p, want := range map[string]bool{DesignDir + "/t-12.md": true, DesignDir + "/ui-spec.md": false, DesignDir + "/t-.md": false, DesignDir + "/t-12a.md": false} {
		if IsTaskDesignNote(p) != want {
			t.Errorf("%s: %v", p, !want)
		}
	}
}
