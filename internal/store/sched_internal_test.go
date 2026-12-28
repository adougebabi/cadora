package store

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

// schedSetup: a project with one single-slot space assigned, and the given tasks created in order
// (each with its first dev run queued).
func schedSetup(t *testing.T, sizes ...string) (*Store, string) {
	t.Helper()
	PasswordRounds = 1000
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	s.Now = func() time.Time { return time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC) }
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "VPS", 1, []string{"linux"}, Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}, Features: []string{FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	for i, size := range sizes {
		if _, err := s.CreateTask("demo", NewTask{Title: "task " + string(rune('A'+i)), Bot: "demo-dev-1", Size: size}); err != nil {
			t.Fatal(err)
		}
	}
	return s, sp
}

func (s *Store) testExec(t *testing.T, q string, args ...any) {
	t.Helper()
	if _, err := s.db.Exec(q, args...); err != nil {
		t.Fatal(err)
	}
}

// Manual order applies to verification and rework after the independent merge slot is filled.
func TestNextRunFollowsManualOrderAcrossKinds(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium", "medium")
	// Queue order T-1 … T-5: T-1 new dev, T-2 rework, T-3 verify, T-4 merge, T-5 new dev.
	for i, id := range []string{"T-1", "T-2", "T-3", "T-4", "T-5"} {
		if _, err := s.MoveTask(id, i+1); err != nil {
			t.Fatal(err)
		}
	}
	s.testExec(t, "UPDATE tasks SET rework_count=1, last_report='验收没通过：标题没对齐' WHERE id='T-2'")
	s.testExec(t, "UPDATE tasks SET state='verifying' WHERE id='T-3'")
	s.testExec(t, "UPDATE runs SET kind='verify', bot_id='' WHERE task_id='T-3'")
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-4'")
	s.testExec(t, "UPDATE runs SET kind='integrate', bot_id='' WHERE task_id='T-4'")

	label := map[string]string{"T-1": "新开发", "T-2": "打回重做", "T-3": "验收", "T-4": "合并", "T-5": "新开发"}
	ranks := s.waitReasons("demo").ranks
	var got []string
	for range 5 {
		spec, err := s.NextRun(sp)
		if err != nil || spec == nil {
			t.Fatalf("next: %v %v (so far %v)", err, spec, got)
		}
		if ranks[spec.TaskID] != len(got)+1 {
			t.Fatalf("dispatch #%d picked %s, initial ranks %v", len(got)+1, spec.TaskID, ranks)
		}
		t.Logf("第 %d 次取：%s %s（%s，队列第 %d 位）", len(got)+1, spec.TaskID, spec.Kind, label[spec.TaskID], spec.TaskID[2]-'0')
		got = append(got, spec.TaskID+":"+spec.Kind)
		// The run finishes, which frees the slot for the next pick.
		s.testExec(t, "UPDATE runs SET state='done', ended=1 WHERE id=?", spec.RunID)
	}
	if want := "T-4:integrate T-1:dev T-2:dev T-3:verify T-5:dev"; strings.Join(got, " ") != want {
		t.Fatalf("order = %v, want %s", got, want)
	}
}

// A higher priority merge or verification takes precedence over older work.
func TestNextRunMergeBeforeNewDev(t *testing.T) {
	s, sp := schedSetup(t, "", "")
	high := "high"
	if _, err := s.UpdateTask("T-2", TaskPatch{Priority: &high}); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-2'")
	s.testExec(t, "UPDATE runs SET kind='integrate', bot_id='' WHERE task_id='T-2'")
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "integrate" || spec.TaskID != "T-2" {
		t.Fatalf("want the merge first: %v %+v", err, spec)
	}
	t.Logf("合并 + 新开发 → 取 %s %s", spec.TaskID, spec.Kind)
}

// C2: verification before rework, and the rework right after.
func TestNextRunVerifyBeforeRework(t *testing.T) {
	s, sp := schedSetup(t, "", "")
	high := "high"
	if _, err := s.UpdateTask("T-2", TaskPatch{Priority: &high}); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE tasks SET rework_count=1, last_report='验收没通过' WHERE id='T-1'")
	s.testExec(t, "UPDATE tasks SET state='verifying' WHERE id='T-2'")
	s.testExec(t, "UPDATE runs SET kind='verify', bot_id='' WHERE task_id='T-2'")
	first, err := s.NextRun(sp)
	if err != nil || first == nil || first.Kind != "verify" {
		t.Fatalf("want the verification first: %v %+v", err, first)
	}
	s.testExec(t, "UPDATE runs SET state='done', ended=1 WHERE id=?", first.RunID)
	second, err := s.NextRun(sp)
	if err != nil || second == nil || second.TaskID != "T-1" || second.Kind != "dev" {
		t.Fatalf("want the rework next: %v %+v", err, second)
	}
	t.Logf("验收 + 打回重做 → 先 %s %s，再 %s %s", first.TaskID, first.Kind, second.TaskID, second.Kind)
}

// C3: non-dev runs follow size-based minutes; dev runs use the configurable dev timeout (default 60).
func TestRunMinutesBySize(t *testing.T) {
	s, sp := schedSetup(t, "small", "medium", "large")
	got := map[string]int{}
	for range 3 {
		spec, err := s.NextRun(sp)
		if err != nil || spec == nil {
			t.Fatalf("next: %v %v", err, spec)
		}
		got[spec.TaskID] = spec.Engine.MaxMinutes
		s.testExec(t, "UPDATE runs SET state='done', ended=1 WHERE id=?", spec.RunID)
	}
	if got["T-1"] != DefaultDevTimeoutMinutes || got["T-2"] != DefaultDevTimeoutMinutes || got["T-3"] != DefaultDevTimeoutMinutes {
		t.Fatalf("default dev minutes = %v, want all %d", got, DefaultDevTimeoutMinutes)
	}
	if runMinutes("small") != 20 || runMinutes("medium") != 60 || runMinutes("large") != 120 {
		t.Fatalf("size minutes = %d/%d/%d", runMinutes("small"), runMinutes("medium"), runMinutes("large"))
	}
	if runMinutes("") != 60 || runMinutes("huge") != 60 {
		t.Fatal("unknown size runs as medium")
	}
}

// C4: large tasks may use more runs than medium and small ones, with and without a project setting.
func TestTaskMaxRunsBySize(t *testing.T) {
	for _, st := range []model.ProjectSettings{{}, {TaskMaxRuns: 2}, {TaskMaxRuns: 20}} {
		small, medium, large := taskMaxRunsFor(st, "small"), taskMaxRunsFor(st, "medium"), taskMaxRunsFor(st, "large")
		if large <= medium || large <= small {
			t.Fatalf("taskMaxRuns=%d: small %d medium %d large %d", st.TaskMaxRuns, small, medium, large)
		}
		t.Logf("项目设置 taskMaxRuns=%d：小 %d 次，中 %d 次，大 %d 次", st.TaskMaxRuns, small, medium, large)
	}

	// End to end: with taskMaxRuns=1, a medium task stops after one run while a large task keeps going.
	s, sp := schedSetup(t, "medium", "large")
	s.testExec(t, `UPDATE projects SET settings=json_set(settings,'$.taskMaxRuns',1) WHERE id='demo'`)
	for range 2 {
		spec, _ := s.NextRun(sp)
		s.testExec(t, "UPDATE runs SET state='done', ended=1 WHERE id=?", spec.RunID)
	}
	s.testExec(t, "INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES('r-m2','T-1','dev','demo-dev-1','','claude','queued',0,1,1,''),('r-l2','T-2','dev','demo-dev-1','','claude','queued',0,2,1,'')")
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != "T-2" {
		t.Fatalf("the large task gets its second run: %v %+v", err, spec)
	}
	s.testExec(t, "UPDATE runs SET state='done', ended=1 WHERE id=?", spec.RunID)
	if spec, _ := s.NextRun(sp); spec != nil {
		t.Fatalf("the medium task is over its cap: %+v", spec)
	}
	var state string
	s.db.QueryRow("SELECT state FROM tasks WHERE id='T-1'").Scan(&state)
	if state != "parked" {
		t.Fatalf("the medium task stops at its cap, state %s", state)
	}
}

func TestSchedulerRetiresStaleRunsForTasksWaitingOnPeople(t *testing.T) {
	for _, state := range []string{"paused", "parked", "awaiting_approval", "awaiting_merge"} {
		t.Run(state, func(t *testing.T) {
			s, sp := schedSetup(t, "medium", "medium")
			old, err := s.NextRun(sp)
			if err != nil || old == nil {
				t.Fatalf("start old run: %+v %v", old, err)
			}
			// Recreate the inconsistent rows left by the old scheduler.
			s.testExec(t, "UPDATE tasks SET state=? WHERE id IN ('T-1','T-2')", state)
			ready, err := s.CreateTask("demo", NewTask{Title: "Ready", Bot: "demo-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			if err := s.Sweep(); err != nil {
				t.Fatal(err)
			}
			next, err := s.NextRun(sp)
			if err != nil || next == nil || next.TaskID != ready.ID {
				var snapshot string
				s.db.QueryRow(`SELECT group_concat(r.id || ':' || r.task_id || ':' || r.state || ':' || t.state, ' ') FROM runs r JOIN tasks t ON t.id=r.task_id`).Scan(&snapshot)
				t.Fatalf("stale running and queued rows must give way to T-3: %+v %v (%s; %+v)", next, err, snapshot, s.waitReasons("demo"))
			}
			for _, id := range []string{"T-1", "T-2"} {
				task, err := s.Task(id)
				if err != nil || task.State != state {
					t.Fatalf("task must stay in %s: %+v %v", state, task, err)
				}
			}
		})
	}
}

// T-100 C1–C5: only queued tasks count, and a move updates every read path.
func TestQueueRankRefresh(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium")
	if task, err := s.Task("T-4"); err != nil || task.QueueRank != 4 || task.Waiting != "槽位已用（0/1）：本项目在 VPS 占 0 个，其他项目占 0 个，下一个空槽先给本项目队列更靠前的任务" {
		t.Fatalf("before dispatch: %+v, %v", task, err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != "T-1" {
		t.Fatalf("first run: %+v, %v", run, err)
	}
	check := func(id string, rank int, reason string) {
		t.Helper()
		task, err := s.Task(id)
		if err != nil || task.QueueRank != rank || task.Waiting != reason {
			t.Fatalf("detail: %+v, %v", task, err)
		}
		tasks, err := s.Tasks("demo")
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range tasks {
			if entry.ID == id {
				if entry.QueueRank != rank || entry.Waiting != reason {
					t.Fatalf("list: %+v", entry)
				}
				return
			}
		}
		t.Fatalf("missing %s", id)
	}
	const full = "槽位已满（1/1）：本项目在 VPS 占 1 个，其他项目占 0 个，空出后按队列顺序安排"
	check("T-2", 1, full)
	check("T-1", 0, "")
	check("T-4", 3, full)
	queue, err := s.MoveTask("T-4", 1)
	if err != nil || queue[0].QueueRank != 1 || queue[0].Waiting != full {
		t.Fatalf("move: %+v, %v", queue, err)
	}
	check("T-4", 1, full)
	check("T-2", 2, full)
}

// T-143 C1: stale integrate runs on non-integrating tasks and resolve runs must not hold the merge lock
// or sit ahead of real integrate runs in the merge queue.
func TestMergeLockIgnoresStaleAndResolveRuns(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	if _, err := s.SetSlots(sp, 3); err != nil {
		t.Fatal(err)
	}
	// T-1 has a stale running integrate run even though the task is in developing.
	s.testExec(t, "UPDATE tasks SET state='developing' WHERE id='T-1'")
	s.testExec(t, "UPDATE runs SET kind='integrate', state='running', space_id=? WHERE task_id='T-1'", sp)
	// T-2 is a resolve run sitting ahead in queue_pos.
	s.MoveTask("T-2", 1)
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-2'")
	s.testExec(t, "UPDATE runs SET kind='resolve', bot_id='' WHERE task_id='T-2'")
	// T-3 is a real integrate run ready to merge.
	s.MoveTask("T-3", 2)
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-3'")
	s.testExec(t, "UPDATE runs SET kind='integrate', bot_id='' WHERE task_id='T-3'")

	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "integrate" || spec.TaskID != "T-3" {
		t.Fatalf("want T-3 integrate to bypass stale integrate and resolve, got %v %+v", err, spec)
	}
}

func TestTransientPreservesPauseCounter(t *testing.T) {
	s, sp := schedSetup(t, "medium")
	s.testExec(t, "UPDATE engine_accounts SET fails=1 WHERE space_id=? AND engine='Claude Code'", sp)
	now := s.Now()
	s.Now = func() time.Time { return now }
	for i, msg := range []string{"connection reset by peer", "DNS lookup failed", "process not responding"} {
		r, err := s.NextRun(sp)
		if err != nil || r == nil {
			t.Fatal(r, err)
		}
		if err := s.FinishRun(sp, r.RunID, RunResult{Outcome: "failed", Summary: msg}); err != nil {
			t.Fatal(err)
		}
		var fails int
		if err := s.db.QueryRow("SELECT fails FROM engine_accounts WHERE space_id=? AND engine='Claude Code'", sp).Scan(&fails); err != nil || fails != 1 {
			t.Fatal(fails, err)
		}
		now = now.Add(30 * time.Second << i)
	}
}
