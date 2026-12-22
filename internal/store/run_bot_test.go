package store

import "testing"

// T-700: cards show the bot of the task's unfinished run; the owning bot stays BotID.
func TestTaskRunBotFollowsUnfinishedRun(t *testing.T) {
	s, _ := schedSetup(t)
	task, err := s.CreateTask("demo", NewTask{By: "pm", Bot: "demo-dev-1", Title: "run bot"})
	if err != nil {
		t.Fatal(err)
	}
	check := func(wantBot, wantKind string) {
		t.Helper()
		got, err := s.Task(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		list, err := s.Tasks("demo")
		if err != nil {
			t.Fatal(err)
		}
		for _, l := range list {
			if l.ID == task.ID && (l.RunBotID != got.RunBotID || l.RunKind != got.RunKind) {
				t.Fatalf("list %q/%q differs from detail %q/%q", l.RunBotID, l.RunKind, got.RunBotID, got.RunKind)
			}
		}
		if got.RunBotID != wantBot || got.RunKind != wantKind || got.BotID != "demo-dev-1" {
			t.Fatalf("got bot=%q runBot=%q runKind=%q, want runBot=%q runKind=%q", got.BotID, got.RunBotID, got.RunKind, wantBot, wantKind)
		}
	}
	s.testExec(t, "DELETE FROM runs WHERE task_id=?", task.ID)
	check("", "")
	s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started)
		VALUES('R-dev',?,'dev','demo-dev-1','','','running',1)`, task.ID)
	s.testExec(t, "UPDATE tasks SET state='developing' WHERE id=?", task.ID)
	check("demo-dev-1", "dev")
	s.testExec(t, "UPDATE runs SET state='succeeded' WHERE id='R-dev'")
	s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started)
		VALUES('R-verify',?,'verify','demo-verify-2','','','queued',2)`, task.ID)
	s.testExec(t, "UPDATE tasks SET state='verifying' WHERE id=?", task.ID)
	check("demo-verify-2", "verify")
	s.testExec(t, "UPDATE runs SET state='succeeded' WHERE id='R-verify'")
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", task.ID)
	check("", "")
}
