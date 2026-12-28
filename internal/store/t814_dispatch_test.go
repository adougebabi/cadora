package store

import (
	"database/sql"
	"fmt"
	"reflect"
	"testing"
	"time"
)

func addDispatchProject(t *testing.T, s *Store, project string, spaces ...string) {
	t.Helper()
	if _, err := s.CreateProject(project, project, "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		if err := s.AssignSpace(project, sp); err != nil {
			t.Fatal(err)
		}
	}
}

func queueDispatchTask(t *testing.T, s *Store, project, bot string, queued int64) string {
	t.Helper()
	task, err := s.CreateTask(project, NewTask{Title: fmt.Sprintf("queue %d", queued), Bot: bot, Size: "medium"})
	if err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE runs SET created=? WHERE task_id=?", queued, task.ID)
	return task.ID
}

func assertNoDispatch(t *testing.T, s *Store, sp string) {
	t.Helper()
	if run, err := s.NextRun(sp); run != nil || err != nil {
		t.Fatalf("expected the remaining work to wait, got %v, %v", run, err)
	}
}

func dispatchParentQueue(t *testing.T) (*Store, string) {
	t.Helper()
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=4 WHERE id=?", sp)
	s.testExec(t, "UPDATE tasks SET kind='parent', state='triage' WHERE id='T-5'")
	s.testExec(t, "UPDATE tasks SET parent_id='T-5' WHERE id<>'T-5'")
	s.testExec(t, "UPDATE runs SET started=1 WHERE task_id='T-1'")
	s.testExec(t, "UPDATE runs SET created=100 WHERE task_id<>'T-5'")
	addDispatchProject(t, s, "other", sp)
	for i := range 4 {
		queueDispatchTask(t, s, "other", "other-dev-1", int64(i+200))
	}
	return s, sp
}

func TestDispatchFairAcrossProjects(t *testing.T) {
	s, sp := dispatchParentQueue(t)
	var got []string
	for range 4 {
		got = append(got, claimSlot(t, s, sp).ProjectID)
	}
	if want := []string{"demo", "other", "demo", "other"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("projects got %v, want %v", got, want)
	}
	assertNoDispatch(t, s, sp)
}

func addDispatchSpace(t *testing.T, s *Store, slots int) string {
	t.Helper()
	invite, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := s.JoinSpace(invite, "second", slots, nil, Detected{OS: "linux", CPUs: 4, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	return sp
}

func addDispatchBot(t *testing.T, s *Store, project, sp string) string {
	t.Helper()
	bot, err := s.AddBoundBot(project, "dev", "second", sp, "script")
	if err != nil {
		t.Fatal(err)
	}
	return bot.ID
}

func TestDispatchTwoSpacesByQueueOrder(t *testing.T) {
	s, a := schedSetup(t)
	b := addDispatchSpace(t, s, 3)
	s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", a)
	if err := s.AssignSpace("demo", b); err != nil {
		t.Fatal(err)
	}
	addDispatchProject(t, s, "other", a, b)
	s.testExec(t, "UPDATE bots SET engine_space_id=? WHERE id='other-dev-1'", a)
	for index, sp := range []string{a, b} {
		bots := []string{"demo-dev-1", "other-dev-1"}
		if sp == b {
			bots = []string{addDispatchBot(t, s, "demo", b), addDispatchBot(t, s, "other", b)}
		}
		var tasks []string
		for i, project := range []string{"other", "demo", "other", "demo"} {
			bot := bots[1-i%2]
			tasks = append(tasks, queueDispatchTask(t, s, project, bot, int64(10*(index+1)+i)))
		}
		// Independent project queue positions should not decide the cross-project turn.
		s.testExec(t, "UPDATE tasks SET queue_pos=queue_pos+1000 WHERE project_id='demo'")
		for _, want := range tasks[:index+2] {
			if run := claimSlot(t, s, sp); run.TaskID != want {
				t.Fatalf("space %s: got %s, want %s", sp, run.TaskID, want)
			}
		}
		assertNoDispatch(t, s, sp)
	}
}

func TestDispatchFillsEachBoundSpace(t *testing.T) {
	s, a := schedSetup(t)
	b := addDispatchSpace(t, s, 3)
	if err := s.AssignSpace("demo", b); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", a)
	bot := addDispatchBot(t, s, "demo", b)
	for i := range 4 {
		queueDispatchTask(t, s, "demo", "demo-dev-1", int64(i+1))
		queueDispatchTask(t, s, "demo", bot, int64(i+10))
	}
	for _, sp := range []struct {
		id, key string
		slots   int
	}{{a, "claude", 2}, {b, "script", 3}} {
		for range sp.slots {
			if run := claimSlot(t, s, sp.id); run.Engine.Key != sp.key {
				t.Fatal(run.Engine.Key)
			}
		}
		assertNoDispatch(t, s, sp.id)
	}
	plan, err := s.SlotShares("demo")
	if err != nil || plan.Total != 5 || plan.Occupied != 5 || len(plan.Spaces) != 2 {
		t.Fatalf("slot plan %+v, %v", plan, err)
	}
	for _, sp := range plan.Spaces {
		if len(sp.Bots) != 1 || sp.Bots[0].Running != sp.Slots || sp.Running != sp.Slots || sp.Available != sp.Slots {
			t.Fatalf("space share %+v", sp)
		}
	}
}

func TestDispatchFairNeverIdles(t *testing.T) {
	for _, blocked := range []string{"dependency", "quota", "budget"} {
		t.Run(blocked, func(t *testing.T) {
			s, sp := schedSetup(t)
			s.testExec(t, "UPDATE spaces SET slots=3 WHERE id=?", sp)
			addDispatchProject(t, s, "other", sp)
			bot := addDispatchBot(t, s, "other", sp)
			demo := queueDispatchTask(t, s, "demo", "demo-dev-1", 1)
			for i := range 4 {
				queueDispatchTask(t, s, "other", bot, int64(i+2))
			}
			switch blocked {
			case "dependency":
				s.testExec(t, `UPDATE tasks SET deps='["missing"]' WHERE id=?`, demo)
			case "quota":
				s.testExec(t, "UPDATE engine_accounts SET state='limited' WHERE engine='Claude Code'")
			case "budget":
				s.testExec(t, `UPDATE projects SET settings=json_set(settings,'$.dailyBudget',0.01) WHERE id='demo'`)
				s.testExec(t, "INSERT INTO usage_ledger(project_id,day,kind,cost,at) VALUES('demo',?,'run',1,?)", s.day(s.now()), s.now())
			}
			if _, err := s.CreateSlotOverride("demo", "test", 1); err != nil {
				t.Fatal(err)
			}
			for range 3 {
				if run := claimSlot(t, s, sp); run.ProjectID != "other" {
					t.Fatalf("blocked on %s, got %s", blocked, run.ProjectID)
				}
			}
			assertNoDispatch(t, s, sp)
			plan, err := s.SlotShares("other")
			if err != nil || len(plan.Spaces) != 1 || plan.Spaces[0].Share != 3 {
				t.Fatalf("blocked project should relinquish its share: %+v, %v", plan, err)
			}
		})
	}
}

func TestDispatchLateProjectGetsNextSlot(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=3 WHERE id=?", sp)
	var running []*RunSpec
	for range 3 {
		running = append(running, claimSlot(t, s, sp))
	}
	addDispatchProject(t, s, "other", sp)
	bot := addDispatchBot(t, s, "other", sp)
	firstLate := queueDispatchTask(t, s, "other", bot, s.now()+100)
	s.testExec(t, "UPDATE tasks SET queue_pos=1000 WHERE id=?", firstLate)
	assertNoDispatch(t, s, sp)
	s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", running[0].RunID)
	if run := claimSlot(t, s, sp); run.TaskID != firstLate {
		t.Fatalf("first freed slot got %s, want %s", run.TaskID, firstLate)
	}
	late := queueDispatchTask(t, s, "other", bot, s.now()+101)
	s.testExec(t, "UPDATE engine_accounts SET state='limited' WHERE engine='脚本'")
	s.testExec(t, "UPDATE runs SET state='done' WHERE id=?", running[1].RunID)
	if run := claimSlot(t, s, sp); run.ProjectID != "demo" {
		t.Fatal(run.ProjectID)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE engine='脚本'")
	s.testExec(t, "UPDATE runs SET state='done' WHERE task_id=? AND state='running'", firstLate)
	if run := claimSlot(t, s, sp); run.TaskID != late {
		t.Fatalf("released slot after quota recovery got %s, want %s", run.TaskID, late)
	}
}

func TestDispatchProjectPriority(t *testing.T) {
	s, sp := dispatchParentQueue(t)
	if run := claimSlot(t, s, sp); run.ProjectID != "demo" {
		t.Fatal(run.ProjectID)
	}
	if _, err := s.CreateSlotOverride("demo", "test", 1); err != nil {
		t.Fatal(err)
	}
	if run := claimSlot(t, s, sp); run.ProjectID != "demo" {
		t.Fatal(run.ProjectID)
	}
	now := s.Now().Add(time.Hour)
	s.Now = func() time.Time { return now }
	for range 2 {
		if run := claimSlot(t, s, sp); run.ProjectID != "other" {
			t.Fatalf("after expiry got %s, want other", run.ProjectID)
		}
	}
	assertNoDispatch(t, s, sp)
}

func TestAPIRunsUseSpaceSlots(t *testing.T) {
	s, sp := schedSetup(t)
	s.testExec(t, "UPDATE spaces SET slots=3 WHERE id=?", sp)
	name, base, m, concurrency := "dispatch", "https://example.com/v1", "model", 1
	instance, err := s.CreateAPIInstance(APIInstanceInput{Name: &name, BaseURL: &base, Model: &m, Key: "test-key", Concurrency: &concurrency})
	if err != nil {
		t.Fatal(err)
	}
	bot, err := s.AddBoundBot("demo", "dev", "API", sp, instance.Key)
	if err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='ok' WHERE engine=?", apiInstanceLabel(instance.ID))
	for i := range 4 {
		queueDispatchTask(t, s, "demo", bot.ID, int64(i+1))
	}
	for range 3 {
		run := claimSlot(t, s, sp)
		if run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != instance.ID {
			t.Fatalf("got %v, want instance %d", run.Engine.APIInstance, instance.ID)
		}
	}
	assertNoDispatch(t, s, sp)
}

func TestDispatchLegacyOrderSwitch(t *testing.T) {
	s, sp := dispatchParentQueue(t)
	if _, err := s.SaveSlotPolicy(false); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		if run := claimSlot(t, s, sp); run.ProjectID != "demo" {
			t.Fatalf("legacy order dispatched %s before started parent finished", run.ProjectID)
		}
	}
	assertNoDispatch(t, s, sp)
}

func TestNextRunManyProjectsTime(t *testing.T) {
	s, sp := schedSetup(t)
	for i := range 10 {
		addDispatchProject(t, s, fmt.Sprintf("team-%d", i), sp)
	}
	if err := s.write(nil, func(tx *sql.Tx) error {
		for i := range 10 {
			project := fmt.Sprintf("team-%d", i)
			bot := project + "-dev-1"
			for j := range 50 {
				id := fmt.Sprintf("T-%d", i*50+j+1)
				if _, err := tx.Exec(`INSERT INTO tasks(id,project_id,title,kind,state,size,bot_id,bot_pinned,queue_pos,updated)
					VALUES(?,?,?,'dev','ready','medium',?,1,?,0)`, id, project, id, bot, j+1); err != nil {
					return err
				}
				if err := queueRun(tx, int64(i*50+j+1), id, "dev", bot, 1); err != nil {
					return err
				}
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	claimSlot(t, s, sp)
	elapsed := time.Since(start)
	t.Logf("claim with 500 queued tasks: %s", elapsed)
	if elapsed > 500*time.Millisecond {
		s.dbTiming.mu.Lock()
		for k, timing := range s.dbTiming.series {
			if k.Operation == "/next" {
				t.Logf("%s: %.1fms", k.Stage, timing.TotalMs)
			}
		}
		s.dbTiming.mu.Unlock()
		t.Fatalf("claim took %s, want at most 500ms", elapsed)
	}
}

// A verifier on a different space consumes only that space's project slot.
func TestDispatchVerifyOnSeparateSpace(t *testing.T) {
	s, a := schedSetup(t, "medium", "medium")
	b := addDispatchSpace(t, s, 2)
	if err := s.AssignSpace("demo", b); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE tasks SET state='verifying' WHERE id IN ('T-1','T-2')")
	s.testExec(t, "UPDATE runs SET kind='verify',bot_id='demo-verify-1' WHERE task_id IN ('T-1','T-2')")
	s.testExec(t, "UPDATE bots SET engine_space_id=? WHERE id='demo-verify-1'", b)
	for range 2 {
		if run := claimSlot(t, s, b); run.Kind != "verify" {
			t.Fatal(run.Kind)
		}
	}
	plan, err := s.SlotShares("demo")
	if err != nil || len(plan.Bots) != 1 || plan.Bots[0].Running != 0 || plan.Occupied != 2 {
		t.Fatalf("verify occupancy: %+v, %v", plan, err)
	}
	assertNoDispatch(t, s, a)
}
