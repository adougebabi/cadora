package store_test

import (
	"encoding/json"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// Deleting a space: its token stops working, its running run is requeued, and projects forget it.
func TestDeleteSpace(t *testing.T) {
	s, c, sp, token := spaceSetup(t)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"devSpaces":["`+sp+`"],"verifySpaces":["`+sp+`"]}`)); err != nil {
		t.Fatal(err)
	}
	bot, _ := s.AddBot("demo", "dev", "脚本", "script")
	task, err := s.CreateTask("demo", store.NewTask{Title: "t", Brief: "true", Bot: bot.ID})
	if err != nil {
		t.Fatal(err)
	}
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("next: %v %v", spec, err)
	}
	c.add(1)
	if err := s.DeleteSpace(sp); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SpaceByToken(token); err == nil {
		t.Fatal("the deleted space's token still works")
	}
	p, _ := s.Project("demo")
	if len(p.Settings.DevSpaces) != 0 || len(p.Settings.VerifySpaces) != 0 {
		t.Fatalf("settings still name the space: %+v", p.Settings)
	}
	runs, _ := s.Runs(task.ID)
	if len(runs) != 2 || runs[0].State != "queued" || runs[1].State != "lost" {
		t.Fatalf("runs = %+v", runs)
	}
	if err := s.DeleteSpace(sp); err == nil {
		t.Fatal("deleted a space twice")
	}
}

// Switching a bot's engine: queued runs follow it, a custom engine is accepted, PM cannot switch, and a
// stuck queued run can be retried.
func TestSwitchEngineAndRetryQueued(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveCustomEngine(engine.CustomDef{Key: "gemini", Command: "gemini -p {prompt}"}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "t", Brief: "b", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	// claude runs out: the run waits in the queue.
	if _, err := s.Hello(sp, "dev", store.Detected{Engines: []string{"script", "gemini"}}, nil); err != nil {
		t.Fatal(err)
	}
	if spec, _ := s.NextRun(sp); spec != nil {
		t.Fatalf("got a run for a missing engine: %+v", spec)
	}
	// Retry replaces the waiting run instead of refusing.
	if _, err := s.TaskAction(task.ID, "retry"); err != nil {
		t.Fatalf("retry of a queued task: %v", err)
	}
	gem := "gemini"
	b, err := s.UpdateBot("demo-dev-1", store.BotPatch{Engine: &gem})
	if err != nil || b.EngineKey != "gemini" || b.Engine != "gemini" {
		t.Fatalf("switch: %+v %v", b, err)
	}
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.Engine.Key != "gemini" || spec.Engine.Custom == nil {
		t.Fatalf("queued run did not follow the bot: %+v %v", spec, err)
	}
	pmEngine := "claude"
	if _, err := s.UpdateBot("demo-pm", store.BotPatch{Engine: &pmEngine}); err == nil {
		t.Fatal("PM got an engine")
	}
	bad := "nope"
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Engine: &bad}); err == nil {
		t.Fatal("unknown engine accepted")
	}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Fallback: &gem}); err != nil {
		t.Fatalf("custom fallback: %v", err)
	}
}
