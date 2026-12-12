package store

import (
	"encoding/json"
	"strings"
	"testing"
)

// designTask creates a dev task that asks for a design first and returns (dev, design) ids.
func designTask(t *testing.T, s *Store, title, reason string) (string, string) {
	t.Helper()
	task, err := s.CreateTask("demo", NewTask{Title: title, Bot: "demo-dev-1", Design: true, DesignReason: reason})
	if err != nil {
		t.Fatal(err)
	}
	if len(task.Deps) != 1 {
		t.Fatalf("a design task must be in front: %+v", task)
	}
	return task.ID, task.Deps[0]
}

// C1: PM's reason for (not) designing is kept on the task and on the design task in front of it.
func TestDesignReasonShownOnTask(t *testing.T) {
	s, _ := schedSetup(t)
	dev, design := designTask(t, s, "收藏夹页面", "有新页面，先出原型确认交互")
	for _, id := range []string{dev, design} {
		task, _ := s.Task(id)
		if task.DesignReason != "有新页面，先出原型确认交互" {
			t.Fatalf("%s designReason = %q", id, task.DesignReason)
		}
	}
	// A task without a design stage keeps the reason too, and has no skip button.
	plain, err := s.CreateTask("demo", NewTask{Title: "只改接口", Bot: "demo-dev-1", DesignReason: "只改接口，没有界面改动"})
	if err != nil {
		t.Fatal(err)
	}
	if plain.DesignReason != "只改接口，没有界面改动" || plain.SkipDesign != nil {
		t.Fatalf("plain task: %+v", plain)
	}
	if _, err := s.CreateTask("demo", NewTask{Title: "x", Bot: "demo-dev-1", DesignReason: strings.Repeat("长", 501)}); err == nil {
		t.Fatal("an over-long reason must be refused")
	}
}

// C2 + C4: skipping moves the dev task from waiting on the design straight to ready, and records who and when.
func TestSkipDesignGoesStraightToDev(t *testing.T) {
	s, sp := schedSetup(t)
	dev, design := designTask(t, s, "收藏夹页面", "有新页面")
	for _, id := range []string{dev, design} {
		task, _ := s.Task(id)
		if g := task.SkipDesign; g == nil || !g.Allowed || g.DesignTask != design || g.DevTask != dev {
			t.Fatalf("%s gate before skip: %+v", id, g)
		}
	}
	got, err := s.SkipDesign(dev, "me")
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "ready" || len(got.Deps) != 0 {
		t.Fatalf("dev task after skip: %+v", got)
	}
	at := s.Now().UnixMilli()
	if r := got.DesignSkip; r == nil || r.By != "me" || r.At != at || r.DesignTask != design || r.DevTask != dev {
		t.Fatalf("skip record on dev task: %+v", r)
	}
	if g := got.SkipDesign; g == nil || g.Allowed || g.Reason != "已经跳过了设计" {
		t.Fatalf("gate after skip: %+v", g)
	}
	d, _ := s.Task(design)
	if d.State != "canceled" || d.DesignSkip == nil || d.DesignSkip.By != "me" || d.SkipDesign == nil || d.SkipDesign.Allowed {
		t.Fatalf("design task after skip: %+v", d)
	}
	var queuedDesign int
	s.db.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND state='queued'", design).Scan(&queuedDesign)
	if queuedDesign != 0 {
		t.Fatal("the design run must be dropped")
	}
	var event string
	s.db.QueryRow("SELECT body FROM messages WHERE kind='event' AND author='user' ORDER BY seq DESC LIMIT 1").Scan(&event)
	if !strings.Contains(event, dev+" 不等设计了") {
		t.Fatalf("event: %s", event)
	}
	// No more waiting for a prototype: the next run is the dev run.
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Kind != "dev" || run.TaskID != dev {
		t.Fatalf("next run: %v %+v", err, run)
	}
	if _, err := s.SkipDesign(dev, "me"); err == nil {
		t.Fatal("skipping twice must be refused")
	}
}

// Skipping works from the design task's page too, also while the prototype waits for approval.
func TestSkipDesignFromDesignTask(t *testing.T) {
	for _, mode := range []string{"prototype", "code"} {
		t.Run(mode, func(t *testing.T) {
			s, sp := schedSetup(t)
			settings, err := json.Marshal(map[string]string{"designMode": mode})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.SaveSettings("demo", settings); err != nil {
				t.Fatal(err)
			}
			dev, design := designTask(t, s, "设置页", "有新页面")
			spec, err := s.NextRun(sp)
			if err != nil || spec == nil || spec.TaskID != design {
				t.Fatalf("design run: %+v %v", spec, err)
			}
			res := RunResult{Outcome: "succeeded", PrototypeArtifact: "A-1"}
			if mode == "code" {
				res = RunResult{Outcome: "succeeded", Branch: spec.Repo.Branch, HeadSHA: "abc123", Pushed: true}
			}
			if err := s.FinishRun(sp, spec.RunID, res); err != nil {
				t.Fatal(err)
			}
			draft, err := s.Task(design)
			if err != nil || draft.State != "awaiting_approval" || draft.PrototypeID == "" {
				t.Fatalf("draft awaiting approval: %+v %v", draft, err)
			}
			if _, err := s.TaskAction(design, "skip_design"); err != nil {
				t.Fatal(err)
			}
			got, err := s.Task(dev)
			if err != nil || got.State != "ready" || len(got.Deps) != 0 || got.DesignSkip == nil || got.DesignSkip.By != "person" {
				t.Fatalf("dev task: %+v %v", got, err)
			}
			proto, err := s.Prototype(draft.PrototypeID)
			if err != nil || proto.State != "skipped" {
				t.Fatalf("skipped draft: %+v %v", proto, err)
			}
			next, err := s.NextRun(sp)
			if err != nil || next == nil || next.TaskID != dev || next.Repo.StartBranch != "" || len(next.Files) != 0 {
				t.Fatalf("development must start without the skipped design: %+v %v", next, err)
			}
		})
	}
}

// C3: once the dev task is in development or later, the button is disabled and the action refused.
func TestSkipDesignDisabledOnceDeveloping(t *testing.T) {
	for _, state := range []string{"developing", "verifying", "awaiting_merge", "integrating", "done"} {
		s, _ := schedSetup(t)
		dev, design := designTask(t, s, "设置页", "有新页面")
		s.testExec(t, "UPDATE tasks SET state=? WHERE id=?", state, dev)
		for _, id := range []string{dev, design} {
			task, _ := s.Task(id)
			if g := task.SkipDesign; g == nil || g.Allowed || g.Reason == "" {
				t.Fatalf("%s (dev %s) gate: %+v", id, state, g)
			}
			t.Logf("开发任务 %s 时 %s 详情：跳过设计不可点（%s）", state, task.Kind, task.SkipDesign.Reason)
		}
		if _, err := s.SkipDesign(dev, "me"); err == nil {
			t.Fatalf("skip must be refused while %s", state)
		}
		if d, _ := s.Task(design); d.State == "canceled" {
			t.Fatal("a refused skip must not touch the design task")
		}
	}
}

// T-165 C3/C4: a pinned development task cannot bypass its design.
func TestQueueDesignDependency(t *testing.T) {
	s, sp := schedSetup(t)
	dev, design := designTask(t, s, "看板", "需要原型")
	queue, err := s.MoveTask(dev, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(queue) != 2 || queue[0].ID != design || queue[1].ID != dev {
		t.Fatalf("sections: %+v", queue)
	}
	for _, entry := range queue {
		if entry.ID == dev && (entry.QueueRank != 0 || entry.QueueWait != "dependency" || !strings.Contains(entry.Waiting, design)) {
			t.Fatalf("waiting: %+v", entry)
		}
		if entry.ID == design && (entry.QueueRank != 1 || entry.QueueReason != "中优先级 · 设计先行") {
			t.Fatalf("design: %+v", entry)
		}
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != design {
		t.Fatalf("first run: %+v %v", run, err)
	}
	s.testExec(t, "UPDATE runs SET state='succeeded' WHERE task_id=?", design)
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", design)
	ready, err := s.Task(dev)
	if err != nil || ready.QueueWait != "" || ready.QueueRank != 1 || ready.QueueReason != "手动调整顺序" {
		t.Fatalf("ready: %+v %v", ready, err)
	}
}
