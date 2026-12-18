package store_test

// cadora: T-559 C3
// cadora: T-559 C4

import (
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// A bot whose rung says 「默认」 (no model) runs on the global tier for its engine and task size; a bot
// overridden in its project keeps its own rung, whatever the global tiers say.
func TestDefaultRungTakesTheGlobalTier(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	saved, err := s.SaveGlobalTiers(store.GlobalTiers{"claude": {
		"small":  {Model: "haiku", Effort: "low"},
		"medium": {Model: "sonnet", Effort: "medium"},
		"large":  {Model: "opus", Effort: "max"},
	}})
	if err != nil || saved["claude"]["large"].Model != "opus" {
		t.Fatalf("save: %+v %v", saved, err)
	}
	if got, _ := s.GlobalTiers(); got["claude"]["medium"].Model != "sonnet" || got["claude"]["medium"].Effort != "medium" {
		t.Fatalf("read back: %+v", got)
	}

	// C3: no ladder on the bot at all → every rung is 「默认」 → the global tier for the task's size.
	s.CreateTask("demo", store.NewTask{Title: "Big one", Bot: "demo-dev-1", Size: "large"})
	r, err := s.NextRun(sp)
	if err != nil || r == nil || r.Kind != "dev" {
		t.Fatalf("dev run: %v %+v", err, r)
	}
	if r.Engine.Model != "opus" || r.Engine.Effort != "max" {
		t.Fatalf("C3: a 「默认」 bot takes the global large tier: %+v", r.Engine)
	}
}

func TestProjectOverrideBeatsTheGlobalTier(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveGlobalTiers(store.GlobalTiers{"claude": {
		"small": {Model: "haiku", Effort: "low"},
		"large": {Model: "opus", Effort: "max"},
	}}); err != nil {
		t.Fatal(err)
	}
	// C4: the bot's large rung is overridden in the project; its small rung stays 「默认」.
	ladder := map[string]model.ModelTier{"large": {Model: "sonnet", Effort: "medium"}}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Tiers: &ladder}); err != nil {
		t.Fatal(err)
	}
	s.CreateTask("demo", store.NewTask{Title: "Big one", Bot: "demo-dev-1", Size: "large"})
	r, err := s.NextRun(sp)
	if err != nil || r == nil {
		t.Fatalf("dev run: %v %+v", err, r)
	}
	if r.Engine.Model != "sonnet" || r.Engine.Effort != "medium" {
		t.Fatalf("C4: the project override wins over the global tier: %+v", r.Engine)
	}
}

func TestGlobalTierValidation(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	bad := []store.GlobalTiers{
		{"claude": {"huge": {Model: "opus"}}},
		{"claude": {"small": {Effort: "turbo"}}},
		{"codex": {"small": {Effort: "max"}}},
		{"claude": {"small": {Model: "opus; rm -rf /"}}},
		{"api": {"small": {Model: "x"}}},
	}
	for _, b := range bad {
		if _, err := s.SaveGlobalTiers(b); err == nil {
			t.Fatalf("accepted %+v", b)
		}
	}
}
