package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// A discussion is answered by the plan bot on its large rung, leaves nothing behind but the answer, and goes
// on from there with everything said so far.
func TestDiscussionWithThePlanBot(t *testing.T) {
	s, sp := journeySpace(t)
	ask := store.NewInvestigation{Question: "后端功能到底如何验证？", Discuss: true}
	if _, err := s.StartInvestigation("demo", ask); code(err) != "NO_PLAN_BOT" {
		t.Fatalf("without a plan bot: %v", err)
	}
	bot, err := s.AddBot("demo", "plan", "方案", "claude")
	if err != nil {
		t.Fatal(err)
	}
	ladder := map[string]model.ModelTier{"large": {Model: "opus", Effort: "high"}}
	if _, err := s.UpdateBot(bot.ID, store.BotPatch{Tiers: &ladder}); err != nil {
		t.Fatal(err)
	}
	task, err := s.StartInvestigation("demo", ask)
	if err != nil {
		t.Fatal(err)
	}
	run, _ := s.NextRun(sp)
	if run == nil || run.TaskID != task.ID || run.Engine.Model != "opus" || !run.Engine.ReadOnly || run.Services {
		t.Fatalf("run: %+v", run)
	}
	if !strings.Contains(run.Brief, "后端功能到底如何验证？") || !strings.Contains(run.Brief, "## 最近的任务") {
		t.Fatalf("brief:\n%s", run.Brief)
	}
	answer := &model.Investigation{Conclusion: "现在没人验整个功能", Proposals: []model.InvestigationProposal{{Title: "擅自建的任务", Confidence: "high"}}}
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Investigation: answer})
	if tasks, _ := s.Tasks("demo"); len(tasks) != 1 {
		t.Fatalf("a discussion created tasks: %+v", tasks)
	}
	var card string
	msgs, _ := s.RecentMessages("pm:demo", 20)
	for _, m := range msgs {
		if m.Kind == "investigation" {
			card = m.ID
		}
	}
	if s.DiscussionOf(card) != task.ID || s.DiscussionOf("M-none") != "" {
		t.Fatalf("the answer card %q does not lead back to the discussion", card)
	}
	if _, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "那为什么不能在 cadora 里解决？", FollowUp: task.ID}); err != nil {
		t.Fatal(err)
	}
	run, _ = s.NextRun(sp)
	for _, want := range []string{"后端功能到底如何验证？", "现在没人验整个功能", "那为什么不能在 cadora 里解决？"} {
		if run == nil || !strings.Contains(run.Brief, want) {
			t.Fatalf("the next turn forgot %q: %+v", want, run)
		}
	}
}
