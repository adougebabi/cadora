package store

import (
	"testing"

	"cadora/internal/model"
)

func TestDispatchBatchAndReassignment(t *testing.T) {
	s, _ := schedSetup(t)
	bot, err := s.AddBot("demo", "dev", "Codex", "codex")
	if err != nil {
		t.Fatal(err)
	}
	messages := func() []model.Message {
		t.Helper()
		ms, err := s.Messages("group:demo")
		if err != nil {
			t.Fatal(err)
		}
		return ms
	}
	before := len(messages())
	const original = "demo-dev-1"
	created, err := s.CreateTasks("demo", "Batch", []NewTask{
		{By: "pm", Title: "A", Bot: original}, {By: "pm", Title: "B", Bot: original},
	})
	if err != nil {
		t.Fatal(err)
	}
	// Same time and parent, separate call.
	single, err := s.CreateTask("demo", NewTask{By: "pm", Title: "C", Parent: created[0].ParentID, Bot: original})
	if err != nil {
		t.Fatal(err)
	}
	ms := messages()[before:]
	if len(ms) != 2 || ms[0].Kind != "dispatch_batch" || ms[1].Kind != "dispatch" || ms[1].Body["taskId"] != single.ID {
		t.Fatalf("expected one batch and one single: %+v", ms)
	}
	if _, err := s.UpdateTask(created[1].ID, TaskPatch{BotID: &bot.ID}); err != nil {
		t.Fatal(err)
	}
	ms = messages()[before:]
	items := ms[0].Body["items"].([]any)
	if len(items) != 2 || items[0].(map[string]any)["taskId"] != created[0].ID || items[0].(map[string]any)["reassignedTo"] != nil {
		t.Fatalf("batch membership: %+v", items)
	}
	second := items[1].(map[string]any)
	if second["taskId"] != created[1].ID || second["to"] != original || second["reassignedTo"] != bot.ID || ms[2].Author != "user" {
		t.Fatalf("wrong handoff: %+v", ms)
	}
	if _, err := s.ReassignTask(created[1].ID, original); err != nil {
		t.Fatal(err)
	}
	if messages()[before].Body["items"].([]any)[1].(map[string]any)["reassignedTo"] != nil {
		t.Fatal("returned to original bot but stale handoff remains")
	}
	// Simulate a pre-upgrade dispatch for the same task.
	s.testExec(t, `INSERT INTO messages(id,conversation_id,author,kind,at,body)
		SELECT 'old',conversation_id,author,kind,at,json_remove(body,'$.live') FROM messages WHERE id=?`, ms[1].ID)
	if _, err := s.ReassignTask(single.ID, bot.ID); err != nil {
		t.Fatal(err)
	}
	ms = messages()[before:]
	if ms[1].Body["to"] != original || ms[1].Body["reassignedTo"] != bot.ID || ms[len(ms)-2].ID != "old" || ms[len(ms)-2].Body["reassignedTo"] != nil {
		t.Fatalf("single/legacy: %+v", ms)
	}
}
