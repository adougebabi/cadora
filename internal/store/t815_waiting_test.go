package store

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestWaitReasonMatchesDispatch(t *testing.T) {
	t.Run("project turn and full space", func(t *testing.T) {
		s, sp := schedSetup(t)
		s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", sp)
		addDispatchProject(t, s, "other", sp)
		first := queueDispatchTask(t, s, "demo", "demo-dev-1", 1)
		if run := claimSlot(t, s, sp); run.TaskID != first {
			t.Fatal(run)
		}
		mine := queueDispatchTask(t, s, "demo", "demo-dev-1", 2)
		other := queueDispatchTask(t, s, "other", "other-dev-1", 3)

		for _, state := range []struct {
			used                    int
			prefix, occupancy, next string
		}{
			{1, "槽位已用", "其他项目占 0 个", "先给占用更少的项目"},
			{2, "槽位已满", "其他项目占 1 个", "空出后"},
		} {
			task, err := s.Task(mine)
			limit := task.SlotLimit
			if err != nil || limit == nil || limit.Kind != "project_turn" || limit.SpaceID != sp ||
				limit.Used != state.used || limit.Limit != 2 || limit.ProjectRunning != 1 || !limit.Overridable {
				t.Fatalf("slot limit: %+v, %v", limit, err)
			}
			if !strings.HasPrefix(task.Waiting, fmt.Sprintf("%s（%d/2）", state.prefix, state.used)) ||
				!strings.Contains(task.Waiting, "本项目在 VPS 占 1 个") ||
				!strings.Contains(task.Waiting, state.occupancy) || !strings.Contains(task.Waiting, state.next) {
				t.Fatalf("waiting: %q", task.Waiting)
			}
			if state.used == 1 {
				if run := claimSlot(t, s, sp); run.TaskID != other {
					t.Fatal(run)
				}
			} else {
				assertNoDispatch(t, s, sp)
			}
		}
	})
	t.Run("bot share", func(t *testing.T) {
		s, sp := schedSetup(t)
		second := addDispatchBot(t, s, "demo", sp)
		started := queueDispatchTask(t, s, "demo", "demo-dev-1", 1)
		claimSlot(t, s, sp)
		s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", sp)
		mine := queueDispatchTask(t, s, "demo", "demo-dev-1", 2)
		next := queueDispatchTask(t, s, "demo", second, 3)
		task, err := s.Task(mine)
		if err != nil || task.SlotLimit == nil || task.SlotLimit.Kind != "bot_share" || task.SlotLimit.Overridable ||
			task.SlotLimit.Used != 1 || task.SlotLimit.Limit != 2 || task.SlotLimit.ProjectRunning != 1 ||
			!strings.HasPrefix(task.Waiting, "槽位已用") || !strings.Contains(task.Waiting, "改派") {
			t.Fatalf("waiting for bot share: %q %+v %v (running %s)", task.Waiting, task.SlotLimit, err, started)
		}
		if run := claimSlot(t, s, sp); run.TaskID != next {
			t.Fatal(run)
		}
	})
}

func TestWaitReasonReadyWhenSlotFree(t *testing.T) {
	s, sp := schedSetup(t)
	addDispatchProject(t, s, "other", sp)
	first := queueDispatchTask(t, s, "other", "other-dev-1", 1)
	next := queueDispatchTask(t, s, "demo", "demo-dev-1", 2)
	waiting := func() {
		t.Helper()
		task, err := s.Task(next)
		if err != nil || task.SlotLimit == nil || !strings.HasPrefix(task.Waiting, "槽位已用（0/1）") {
			t.Fatalf("the earlier project should get the free slot first: %q %+v %v", task.Waiting, task.SlotLimit, err)
		}
	}
	waiting()
	// Give the earlier project an override but make its only queued task ineligible.
	if _, err := s.CreateSlotOverride("other", "tester", 1); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE tasks SET deps='[\"missing\"]' WHERE id=?", first)
	task, err := s.Task(next)
	if err != nil || task.Waiting != "马上开始" || task.SlotLimit != nil {
		t.Fatalf("an ineligible project should leave the free slot to this task: %q %+v %v", task.Waiting, task.SlotLimit, err)
	}
	if run := claimSlot(t, s, sp); run.TaskID != next {
		t.Fatal(run)
	}
}

func TestSlotWaitKeepsQueueRank(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	claimSlot(t, s, sp)
	if _, err := s.MoveTask("T-3", 1); err != nil {
		t.Fatal(err)
	}
	tasks, err := s.Tasks("demo")
	if err != nil {
		t.Fatal(err)
	}
	ranks := map[string]int{}
	for _, task := range tasks {
		ranks[task.ID] = task.QueueRank
		if task.ID == "T-3" && (task.QueueReason != "手动调整顺序" || task.QueueWait != "" ||
			task.SlotLimit == nil || task.SlotLimit.Kind != "space_full") {
			t.Fatalf("moved task: order %q, waiting group %q, limit %+v", task.QueueReason, task.QueueWait, task.SlotLimit)
		}
	}
	if ranks["T-3"] != 1 || ranks["T-2"] != 2 {
		t.Fatalf("ranks after move: %v", ranks)
	}
	s.testExec(t, "UPDATE runs SET state='canceled' WHERE task_id='T-1'")
	if run := claimSlot(t, s, sp); run.TaskID != "T-3" {
		t.Fatal(run)
	}
}

func TestSlotReasonsHideOtherProjects(t *testing.T) {
	s, sp := schedSetup(t)
	addDispatchProject(t, s, "foreign-id", sp)
	s.testExec(t, "UPDATE projects SET name='Foreign Name' WHERE id='foreign-id'")
	other := queueDispatchTask(t, s, "foreign-id", "foreign-id-dev-1", 1)
	claimSlot(t, s, sp)
	mine := queueDispatchTask(t, s, "demo", "demo-dev-1", 2)
	task, err := s.Task(mine)
	if err != nil || !strings.Contains(task.Waiting, "其他项目占 1 个") {
		t.Fatalf("waiting: %q %v", task.Waiting, err)
	}
	status, err := s.Status("demo")
	if err != nil {
		t.Fatal(err)
	}
	counts, err := s.ProjectRunCounts("demo")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(encodeJSON(status), `"available":0`) || !strings.Contains(counts.Line(), "当前可用 0") {
		t.Fatalf("availability: %+v, %s", status.Spaces[0], counts.Line())
	}
	for _, msg := range []string{task.Waiting, encodeJSON(status), counts.Line()} {
		for _, secret := range []string{"foreign-id", "Foreign Name", other, "queue 1"} {
			if strings.Contains(msg, secret) {
				t.Fatalf("foreign project detail %q leaked in %s", secret, msg)
			}
		}
	}
}

func TestSlotLimitShowsPriority(t *testing.T) {
	s, sp := schedSetup(t)
	addDispatchProject(t, s, "other", sp)
	queueDispatchTask(t, s, "other", "other-dev-1", 1)
	claimSlot(t, s, sp)
	mine := queueDispatchTask(t, s, "demo", "demo-dev-1", 2)
	check := func(override SlotOverride) {
		t.Helper()
		task, err := s.Task(mine)
		limit := task.SlotLimit
		if err != nil || limit == nil || limit.Kind != "project_turn" ||
			limit.Overridable != (override.ID == 0) || limit.OverrideID != override.ID || limit.Until != override.Until {
			t.Fatalf("priority %+v: limit %+v, %v", override, limit, err)
		}
	}
	check(SlotOverride{})
	o, err := s.CreateSlotOverride("demo", "tester", 1)
	if err != nil {
		t.Fatal(err)
	}
	check(o)
	initial := s.Now()
	s.Now = func() time.Time { return initial.Add(time.Hour) }
	check(SlotOverride{})
	o, err = s.CreateSlotOverride("demo", "tester", 1)
	if err != nil {
		t.Fatal(err)
	}
	check(o)
	if err := s.RevokeSlotOverride(o.ID, "tester"); err != nil {
		t.Fatal(err)
	}
	check(SlotOverride{})
}
