package store

import (
	"strings"
	"testing"

	"cadora/internal/model"
)

// The dev brief asks for a tagged regression test per kept criterion and says how it is judged; the AI
// verify bot judges every criterion, kept ones too: the dev bot wrote their tests.
func TestRegressionBriefAndAIScope(t *testing.T) {
	criteria := []model.Criterion{{ID: "C1", Text: "甲", Keep: true}, {ID: "C2", Text: "乙"}, {ID: "C3", Text: "丙", Keep: true, Guard: true}}
	b := renderBrief("T-9", "标题", "", criteria, "cadora/T-9", "")
	for _, want := range []string{"## 要留在仓库里的回归测试", "- C1：甲\n", "- C3：丙（守护型", "cadora: T-9 C1", "改动前也能通过的测试说明没测到这次的改动"} {
		if !strings.Contains(b, want) {
			t.Errorf("brief misses %q:\n%s", want, b)
		}
	}
	if strings.Contains(renderBrief("T-9", "标题", "", criteria[1:2], "b", ""), "回归测试") {
		t.Error("no kept criteria, no section")
	}
	sp := RunSpec{TaskID: "T-9", Engine: EngineSpec{Key: "claude"}}
	aiVerifySpec(&sp, "标题", "", criteria, nil)
	var ids []string
	for _, c := range sp.Criteria {
		ids = append(ids, c.ID)
	}
	if strings.Join(ids, ",") != "C1,C2,C3" {
		t.Fatalf("AI judges %v, want C1,C2,C3", ids)
	}
}
