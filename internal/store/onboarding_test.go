package store_test

import (
	"encoding/json"
	"strings"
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
		t.Fatal("PM put on a CLI engine")
	}
	bad := "nope"
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Engine: &bad}); err == nil {
		t.Fatal("unknown engine accepted")
	}
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Fallback: &gem}); err != nil {
		t.Fatalf("custom fallback: %v", err)
	}
}

func TestSlotLimits(t *testing.T) {
	for _, c := range []struct {
		det       store.Detected
		max, reco int
	}{
		{store.Detected{CPUs: 4, MemoryM: 8192}, 4, 2},
		{store.Detected{CPUs: 8, MemoryM: 32768}, 8, 4},
		{store.Detected{CPUs: 4, MemoryM: 23552}, 4, 2},
		{store.Detected{CPUs: 2, MemoryM: 2048}, 2, 1},
		{store.Detected{CPUs: 64, MemoryM: 262144}, 16, 16},
		{store.Detected{}, 16, 16},
	} {
		if m, r := store.SlotLimits(c.det); m != c.max || r != c.reco {
			t.Errorf("%+v: max %d reco %d, want %d %d", c.det, m, r, c.max, c.reco)
		}
	}
}

// Slots are set from the app within the space's limits and reach the space with its next hello.
// The Spaces page sets how many verifications a space builds at once; the space hears it at its next hello.
func TestSetHeavyRuns(t *testing.T) {
	s, _, sp, _ := spaceSetup(t) // 4 CPUs
	s.SetSlots(sp, 3)
	got, err := s.SetHeavyRuns(sp, 3)
	if err != nil || got.HeavyRuns != 3 {
		t.Fatalf("set 3: %+v %v", got, err)
	}
	reply, err := s.Hello(sp, "dev", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}}, nil)
	if err != nil || reply.HeavyRuns != 3 {
		t.Fatalf("hello heavyRuns = %d %v", reply.HeavyRuns, err)
	}
	for _, bad := range []int{-1, 4} {
		if _, err := s.SetHeavyRuns(sp, bad); err == nil {
			t.Errorf("accepted %d", bad)
		}
	}
	if got, err := s.SetHeavyRuns(sp, 0); err != nil || got.HeavyRuns != 0 {
		t.Fatalf("back to default: %+v %v", got, err)
	}
}

func TestSetSlots(t *testing.T) {
	s, _, sp, _ := spaceSetup(t) // 4 CPUs, 8 GB
	got, err := s.SetSlots(sp, 3)
	if err != nil || got.Slots != 3 || got.MaxSlots != 4 || got.RecommendedSlots != 2 {
		t.Fatalf("set 3: %+v %v", got, err)
	}
	reply, err := s.Hello(sp, "dev", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}}, nil)
	if err != nil || reply.Slots != 3 {
		t.Fatalf("hello slots = %d %v", reply.Slots, err)
	}
	for _, bad := range []int{0, -1, 5, 17} {
		if _, err := s.SetSlots(sp, bad); err == nil {
			t.Errorf("accepted %d slots", bad)
		} else if !strings.Contains(err.Error(), "1 to 4") {
			t.Errorf("%d: message does not give the range: %v", bad, err)
		}
	}
	list, _ := s.Spaces()
	if list[0].Slots != 3 {
		t.Fatalf("a rejected change altered the slots: %d", list[0].Slots)
	}
	if _, err := s.SetSlots("nope", 1); err == nil {
		t.Fatal("unknown space")
	}
}

func TestSaveSettingsSyncsSpaceAssignments(t *testing.T) {
	s, _, sp1, _ := spaceSetup(t)
	code, _ := s.CreateInvite()
	sp2, _, err := s.JoinSpace(code, "Second Space", 1, []string{"darwin"}, store.Detected{OS: "darwin", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"devSpaces":["`+sp1+`","`+sp2+`"],"verifySpaces":["`+sp2+`"]}`)); err != nil {
		t.Fatal(err)
	}
	spaces, err := s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		if len(sp.Projects) != 1 || sp.Projects[0] != "demo" {
			t.Fatalf("space %s projects = %v, want [demo]", sp.ID, sp.Projects)
		}
	}
	// Removing sp1 from both devSpaces and verifySpaces unassigns it while keeping sp2.
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"devSpaces":["`+sp2+`"],"verifySpaces":["`+sp2+`"]}`)); err != nil {
		t.Fatal(err)
	}
	spaces, err = s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		if sp.ID == sp1 && len(sp.Projects) != 0 {
			t.Fatalf("removed space %s still has projects %v", sp1, sp.Projects)
		}
		if sp.ID == sp2 && (len(sp.Projects) != 1 || sp.Projects[0] != "demo") {
			t.Fatalf("kept space %s projects = %v, want [demo]", sp2, sp.Projects)
		}
	}
}
