package store

import (
	"strings"
	"testing"
)

// What he says to a bot reaches its running run when the engine takes input; the run's next report hands
// it over once; a run that had stopped taking input sends it back and it becomes a note for the next run.
func TestSteerTask(t *testing.T) {
	s, _, sp, _ := patrolSetup(t, true, 0)
	task, err := s.CreateTask("demo", NewTask{Title: "看板标题", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if r, err := s.SteerTask(task.ID, "按钮也改成灰色", "user"); err != nil || r.Reason != SteerNotRunning {
		t.Fatalf("not running: %+v %v", r, err)
	}
	s.db.Exec("DELETE FROM runs WHERE task_id=?", task.ID)
	run := func(id, kind, key string) {
		t.Helper()
		if _, err := s.db.Exec(`INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,spec,created) VALUES(?,?,?,?,?,?, 'running', 1, ?, 1)`,
			id, task.ID, kind, "demo-dev-1", sp, key, `{"engine":{"key":"`+key+`"}}`); err != nil {
			t.Fatal(err)
		}
	}
	run("R-v", "verify", "claude")
	if r, _ := s.SteerTask(task.ID, "x", "user"); r.Reason != SteerNotRunning {
		t.Fatalf("verification takes no steer: %+v", r)
	}
	run("R-o", "dev", "opencode")
	if r, _ := s.SteerTask(task.ID, "x", "user"); r.Reason != SteerEngine {
		t.Fatalf("opencode: %+v", r)
	}
	for _, key := range []string{"codex", "antigravity", "api"} {
		if !steerEngine(key) {
			t.Fatalf("%s should support steering", key)
		}
	}
	s.db.Exec("UPDATE runs SET state='succeeded' WHERE id IN ('R-o','R-v')")
	run("R-d", "dev", "claude")
	r, err := s.SteerTask(task.ID, "按钮也改成灰色", "user")
	if err != nil || r.RunID != "R-d" {
		t.Fatalf("steer: %+v %v", r, err)
	}
	cancel, steer, err := s.RunEventsSteer(sp, "R-d", nil)
	if err != nil || cancel || len(steer) != 1 || steer[0] != "按钮也改成灰色" {
		t.Fatalf("handed over: %v %v %v", cancel, steer, err)
	}
	if _, again, _ := s.RunEventsSteer(sp, "R-d", nil); len(again) != 0 {
		t.Fatalf("handed over twice: %v", again)
	}
	for i := 1; i < MaxSteersPerRun; i++ {
		s.SteerTask(task.ID, "再补一句", "user")
	}
	if r, _ := s.SteerTask(task.ID, "第六句", "user"); r.Reason != SteerLimit {
		t.Fatalf("limit: %+v", r)
	}
	if _, _, err := s.RunEventsSteer(sp, "R-d", []RunEvent{{Kind: "steer_missed", Text: "标题加粗"}}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if !strings.Contains(got.Brief, "## 你的补充说明\n标题加粗") {
		t.Fatalf("missed steer not kept for the next run: %q", got.Brief)
	}
}
