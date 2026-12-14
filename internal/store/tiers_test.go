package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func tiersOf(m map[string]model.ModelTier) *map[string]model.ModelTier { return &m }

// A bot's ladder: building follows the task's size, checking work takes the small rung.
func TestRunsTakeTheirTierFromTheBotsLadder(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	ladder := tiersOf(map[string]model.ModelTier{
		"small": {Model: "haiku", Effort: "low"},
		"large": {Model: "opus", Effort: "high"},
	})
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Tiers: ladder}); err != nil {
		t.Fatal(err)
	}
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Tiers: tiersOf(map[string]model.ModelTier{"small": {Model: "haiku", Effort: "low"}})}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Big one", Bot: "demo-dev-1", Size: "large", Criteria: []model.Criterion{{Text: "当打开首页时，应看到问候语"}}})
	dev, err := s.NextRun(sp)
	if err != nil || dev == nil || dev.Kind != "dev" {
		t.Fatalf("dev run: %v %+v", err, dev)
	}
	if dev.Engine.Model != "opus" || dev.Engine.Effort != "high" {
		t.Fatalf("a large task takes the large rung: %+v", dev.Engine)
	}
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234"})
	ver, _ := s.NextRun(sp)
	if ver == nil || ver.Kind != "verify" || ver.Engine.Model != "haiku" || ver.Engine.Effort != "low" {
		t.Fatalf("the AI verify bot takes the small rung: %+v", ver)
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}}})
	if got, _ := s.Task(task.ID); got.State != "awaiting_merge" {
		t.Fatalf("task = %s", got.State)
	}
	// A medium task with no medium rung: the bot's default (no model, no effort).
	s.CreateTask("demo", store.NewTask{Title: "Medium one", Bot: "demo-dev-1"})
	if r, _ := s.NextRun(sp); r == nil || r.Engine.Model != "" || r.Engine.Effort != "" {
		t.Fatalf("medium: %+v", r)
	}
}

func TestTierValidation(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	bad := []map[string]model.ModelTier{
		{"huge": {Model: "opus"}},
		{"small": {Effort: "turbo"}},         // not a Claude effort
		{"small": {Model: "opus; rm -rf /"}}, // not a model name
	}
	for _, b := range bad {
		if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Tiers: tiersOf(b)}); err == nil {
			t.Fatalf("accepted %+v", b)
		}
	}
	ok := tiersOf(map[string]model.ModelTier{"large": {Model: "opus", Effort: "max"}, "small": {}})
	b, err := s.UpdateBot("demo-dev-1", store.BotPatch{Tiers: ok})
	if err != nil || len(b.Tiers) != 1 || b.Tiers["large"].Effort != "max" {
		t.Fatalf("saved: %+v %v", b, err)
	}
	// Another engine: the ladder (Claude model names) is cleared.
	codex := "codex"
	if b, err = s.UpdateBot("demo-dev-1", store.BotPatch{Engine: &codex}); err != nil || len(b.Tiers) != 0 {
		t.Fatalf("engine switch keeps tiers: %+v %v", b, err)
	}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Tiers: tiersOf(map[string]model.ModelTier{"large": {Effort: "max"}})}); err == nil || !strings.Contains(err.Error(), "minimal/low/medium/high") {
		t.Fatalf("codex has no max effort: %v", err)
	}
}
