package pm

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// The weekly note carries the rule checkup and how to act on it, and says nothing about it when it is empty.
func TestRetroNoteRuleCheckup(t *testing.T) {
	j := &store.RetroJob{Kind: store.RetroWeekly, Digest: &store.RetroDigest{}, CheckupRuns: 42, Checkup: []store.RuleHealth{
		{Path: ".cadora/rules/gate.md", Title: "产出检查", Finding: store.RuleEnforced, Note: "代码已经在做"},
	}}
	got := retroNote(j)
	for _, want := range []string{"规则体检", "42 次 bot 运行", "status: retired", ".cadora/rules/gate.md"} {
		if !strings.Contains(got, want) {
			t.Errorf("note misses %q", want)
		}
	}
	j.Checkup = nil
	if strings.Contains(retroNote(j), "规则体检") {
		t.Error("no checkup, no section")
	}
}
