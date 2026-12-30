package store_test

import (
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// Verification thinks hard on the cheap model unless the verify bot was told otherwise, and a task that keeps
// being sent back climbs a rung.
func TestVerifyThinksHardAndStuckTasksClimb(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveGlobalTiers(store.GlobalTiers{"claude": {
		"small": {Model: "haiku", Effort: "low"}, "medium": {Model: "sonnet", Effort: "medium"}, "large": {Model: "opus", Effort: "high"},
	}}); err != nil {
		t.Fatal(err)
	}
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	s.CreateTask("demo", store.NewTask{Title: "Small one", Bot: "demo-dev-1", Size: "small", Criteria: []model.Criterion{{Text: "当打开首页时，应看到问候语"}}})
	want := []struct{ dev, verify string }{{"haiku/low", "haiku/high"}, {"haiku/low", "haiku/high"}, {"sonnet/medium", "sonnet/high"}}
	for i, w := range want {
		dev, err := s.NextRun(sp)
		if err != nil || dev == nil || dev.Kind != "dev" {
			t.Fatalf("round %d dev: %v %+v", i, err, dev)
		}
		if got := dev.Engine.Model + "/" + dev.Engine.Effort; got != w.dev {
			t.Fatalf("round %d dev ran on %s, want %s", i, got, w.dev)
		}
		s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc123" + string(rune('0'+i))})
		ver, _ := s.NextRun(sp)
		if ver == nil || ver.Kind != "verify" {
			t.Fatalf("round %d verify: %+v", i, ver)
		}
		if got := ver.Engine.Model + "/" + ver.Engine.Effort; got != w.verify {
			t.Fatalf("round %d verify ran on %s, want %s", i, got, w.verify)
		}
		// A different check each round: the same criterion failing twice in a row goes to PM instead.
		s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "lint-" + string(rune('a'+i)), Status: "fail", Summary: "no"}, {ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}}})
	}
}
