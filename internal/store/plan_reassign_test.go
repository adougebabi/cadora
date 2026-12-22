package store_test

import (
	"slices"
	"testing"

	"cadora/internal/store"
)

func liveRuns(t *testing.T, s *store.Store, taskID string) (n int, bot string) {
	t.Helper()
	if err := store.QueryRowForTest(s, "SELECT COUNT(*), COALESCE(MAX(bot_id),'') FROM runs WHERE task_id=? AND state IN ('queued','running')", taskID).Scan(&n, &bot); err != nil {
		t.Fatal(err)
	}
	return n, bot
}

// C1: a running plan reassigned to another enabled plan bot keeps one run the new bot can take, also
// after reassigning again and after the sweep and the self-heal ran.
func TestReassignRunningPlan(t *testing.T) {
	s, sp := planRewriteSetup(t)
	other, err := s.AddBoundBot("demo", "plan", "方案二", sp, "claude")
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏", Brief: "消息可以收藏"})
	if err != nil {
		t.Fatal(err)
	}
	first := task.BotID
	run := nextPlanRun(t, s, sp, task.ID)
	got, err := s.ReassignTask(task.ID, other.ID)
	if err != nil || got.State != "ready" || got.BotID != other.ID {
		t.Fatalf("reassign: %v %+v", err, got)
	}
	if cancel, _ := s.RunEvents(sp, run.RunID, nil); !cancel {
		t.Fatal("the old run is not stopped")
	}
	if n, bot := liveRuns(t, s, task.ID); n != 1 || bot != other.ID {
		t.Fatalf("live runs = %d on %q", n, bot)
	}
	// Reassigning again (back and forth) and the patrols leave one run.
	for _, b := range []string{first, other.ID, other.ID} {
		if _, err := s.ReassignTask(task.ID, b); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if h, err := s.HealDispatch("demo"); err != nil || len(h.Requeued) != 0 {
		t.Fatalf("heal: %v %+v", err, h)
	}
	if n, bot := liveRuns(t, s, task.ID); n != 1 || bot != other.ID {
		t.Fatalf("live runs = %d on %q", n, bot)
	}
	next := nextPlanRun(t, s, sp, task.ID)
	if next.RunID == run.RunID {
		t.Fatal("the canceled run came back")
	}
	if _, err := s.ReassignTask(task.ID, "demo-dev-1"); err == nil {
		t.Fatal("a dev bot cannot take a plan")
	}
}

// C2: a ready plan without a live run gets one from the self-heal and from the sweep; plans awaiting
// approval or parked, and ready ones already queued, are left alone; position and answers stay.
func TestReadyPlanWithoutRunIsQueuedOnce(t *testing.T) {
	s, _ := planRewriteSetup(t)
	mk := func(title string) string {
		task, err := s.CreatePlanTask("demo", store.NewPlan{Title: title, Brief: "b"})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	lostA, lostB, queued, waiting, parked := mk("A"), mk("B"), mk("C"), mk("D"), mk("E")
	for _, id := range []string{lostA, lostB, waiting, parked} {
		if err := store.ExecForTest(s, "UPDATE runs SET state='canceled' WHERE task_id=? AND state='queued'", id); err != nil {
			t.Fatal(err)
		}
	}
	store.ExecForTest(s, "UPDATE tasks SET state='awaiting_approval' WHERE id=?", waiting)
	store.ExecForTest(s, "UPDATE tasks SET state='parked' WHERE id=?", parked)
	for _, q := range []string{
		"INSERT INTO plans(task_id,version,content,created) VALUES(?,1,'{}',1)",
		"INSERT INTO plan_answers(task_id,version,question,text) VALUES(?,1,1,'用 sqlite')",
		"UPDATE runs SET limit_record='{\"source\":\"quota\"}' WHERE task_id=?",
	} {
		if err := store.ExecForTest(s, q, lostA); err != nil {
			t.Fatal(err)
		}
	}
	var pos int
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", lostA).Scan(&pos)

	h, err := s.HealDispatch("demo")
	if err != nil || !slices.Equal(h.Requeued, []string{lostA, lostB}) {
		t.Fatalf("heal: %v %+v", err, h)
	}
	if err := store.ExecForTest(s, "UPDATE runs SET state='canceled' WHERE task_id=? AND state='queued'", lostB); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]int{lostA: 1, lostB: 1, queued: 1, waiting: 0, parked: 0} {
		if n, _ := liveRuns(t, s, id); n != want {
			t.Errorf("%s: %d live runs, want %d", id, n, want)
		}
	}
	var answers, limits, after int
	store.QueryRowForTest(s, "SELECT COUNT(*) FROM plan_answers WHERE task_id=?", lostA).Scan(&answers)
	store.QueryRowForTest(s, "SELECT COUNT(*) FROM runs WHERE task_id=? AND limit_record<>''", lostA).Scan(&limits)
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", lostA).Scan(&after)
	if answers != 1 || limits != 1 || after != pos {
		t.Fatalf("answers %d, limit records %d, queue_pos %d→%d", answers, limits, pos, after)
	}
}

// C3: a plan an old reassignment left without a state goes back to ready on its current bot when the
// run history shows it; without that evidence, or when the repair fails, it is left as it was.
func TestLegacyReassignedPlanRepaired(t *testing.T) {
	s, sp := planRewriteSetup(t)
	other, _ := s.AddBoundBot("demo", "plan", "方案二", sp, "claude")
	legacy, _ := s.CreatePlanTask("demo", store.NewPlan{Title: "旧改派", Brief: "b"})
	unknown, _ := s.CreatePlanTask("demo", store.NewPlan{Title: "来历不明", Brief: "b"})
	broken, _ := s.CreatePlanTask("demo", store.NewPlan{Title: "修不了", Brief: "b"})
	var pos int
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", legacy.ID).Scan(&pos)
	// What the old code left: the running run canceled by the reassignment, the task bound to the new
	// bot with an empty state.
	for _, id := range []string{legacy.ID, broken.ID} {
		store.ExecForTest(s, "UPDATE runs SET state='canceled', cancel=1, started=1, summary='改派给 方案二' WHERE task_id=?", id)
		store.ExecForTest(s, "UPDATE tasks SET state='', bot_id=? WHERE id=?", other.ID, id)
	}
	store.ExecForTest(s, "UPDATE tasks SET bot_id='' WHERE id=?", broken.ID)
	store.ExecForTest(s, "UPDATE runs SET state='canceled', summary='已取消' WHERE task_id=?", unknown.ID)
	store.ExecForTest(s, "UPDATE tasks SET state='' WHERE id=?", unknown.ID)

	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(legacy.ID)
	var after int
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", legacy.ID).Scan(&after)
	if got.State != "ready" || got.BotID != other.ID || after != pos {
		t.Fatalf("legacy plan: %+v pos %d→%d", got, pos, after)
	}
	if n, bot := liveRuns(t, s, legacy.ID); n != 1 || bot != other.ID {
		t.Fatalf("live runs = %d on %q", n, bot)
	}
	if runs, _ := s.Runs(legacy.ID); len(runs) != 2 {
		t.Fatalf("history not kept: %+v", runs)
	}
	for _, id := range []string{unknown.ID, broken.ID} {
		if got, _ := s.Task(id); got.State != "" {
			t.Errorf("%s repaired without evidence or after a failure: %q", id, got.State)
		}
		if n, _ := liveRuns(t, s, id); n != 0 {
			t.Errorf("%s got a run", id)
		}
	}
}
