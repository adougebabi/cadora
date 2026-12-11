package store_test

import (
	"encoding/json"
	"testing"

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
