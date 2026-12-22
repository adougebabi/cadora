package store_test

import (
	"slices"
	"strings"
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
	lostA, lostB, queued, waiting, parked, paused := mk("A"), mk("B"), mk("C"), mk("D"), mk("E"), mk("F")
	// B once failed on quota after a manual reset; that run is history, a later one got lost.
	quotaFailed := "UPDATE runs SET state='failed', quota_reset_id=1, result='{\"outcome\":\"quota\"}' WHERE task_id=? AND state='queued'"
	if err := store.ExecForTest(s, quotaFailed, lostB); err != nil {
		t.Fatal(err)
	}
	store.ExecForTest(s, "INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?||'-2',?,'plan','','','claude','queued',0,5,1,'排队中')", lostB, lostB)
	// F's latest run is that quota failure: it waits for the quota and resumes by itself.
	store.ExecForTest(s, quotaFailed, paused)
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
	for id, want := range map[string]int{lostA: 1, lostB: 1, queued: 1, waiting: 0, parked: 0, paused: 0} {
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
	mk := func(title string) string {
		task, err := s.CreatePlanTask("demo", store.NewPlan{Title: title, Brief: "b"})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	direct, swept, unknown, broken := mk("旧改派后直接巡检"), mk("旧改派后已被旧巡检取消"), mk("来历不明"), mk("修不了")
	var pos int
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", direct).Scan(&pos)
	// What the old reassignment did to a running plan: cancel the run, queue a new one for the new bot,
	// then write the state from a map without "plan" (an empty state).
	legacy := func(id, bot string) {
		t.Helper()
		for _, q := range []string{
			"UPDATE runs SET state='canceled', cancel=1, started=1, ended=2, summary='改派给 方案二' WHERE task_id=?",
			"INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?||'-q',?,'plan',?,'','claude','queued',0,3,1,'排队中')",
			"UPDATE tasks SET state='', bot_id=? WHERE id=?",
		} {
			var err error
			switch {
			case strings.HasPrefix(q, "INSERT"):
				err = store.ExecForTest(s, q, id, id, bot)
			case strings.HasPrefix(q, "UPDATE tasks"):
				err = store.ExecForTest(s, q, bot, id)
			default:
				err = store.ExecForTest(s, q, id)
			}
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	legacy(direct, other.ID)
	legacy(swept, other.ID)
	legacy(broken, "")
	// An older sweep (releaseEndedRuns) already canceled the queued run nobody could take.
	store.ExecForTest(s, "UPDATE runs SET state='canceled', cancel=1, ended=4, summary='已取消' WHERE task_id=? AND state='queued'", swept)
	store.ExecForTest(s, "UPDATE runs SET state='canceled', summary='已取消' WHERE task_id=?", unknown)
	store.ExecForTest(s, "UPDATE tasks SET state='' WHERE id=?", unknown)

	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{direct, swept} {
		got, _ := s.Task(id)
		if got.State != "ready" || got.BotID != other.ID {
			t.Errorf("%s: %+v", id, got)
		}
		if n, bot := liveRuns(t, s, id); n != 1 || bot != other.ID {
			t.Errorf("%s: live runs = %d on %q", id, n, bot)
		}
		if runs, _ := s.Runs(id); len(runs) < 2 {
			t.Errorf("%s: history not kept: %+v", id, runs)
		}
	}
	var after int
	store.QueryRowForTest(s, "SELECT queue_pos FROM tasks WHERE id=?", direct).Scan(&after)
	if after != pos {
		t.Errorf("queue_pos %d→%d", pos, after)
	}
	for _, id := range []string{unknown, broken} {
		if got, _ := s.Task(id); got.State != "" {
			t.Errorf("%s repaired without evidence or after a failure: %q", id, got.State)
		}
		if n, _ := liveRuns(t, s, id); n != 0 {
			t.Errorf("%s got a run", id)
		}
	}
	// A second sweep changes nothing more.
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if n, _ := liveRuns(t, s, direct); n != 1 {
		t.Errorf("second sweep: %d live runs", n)
	}
}
