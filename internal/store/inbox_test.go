package store_test

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// C1–C4. The optional export feeds the same records and responses to Playwright.
func TestBlockedInbox(t *testing.T) {
	s := open(t)
	now := s.Now().UnixMilli()
	until := s.Now().Add(time.Hour).UnixMilli()
	data := store.ImportData{
		Projects: []model.Project{{ID: "demo", Name: "Cadora", TargetBranch: "dev"}},
		Spaces: []model.Space{{ID: "sp", Name: "开发空间", State: "online", Engines: []model.EngineState{
			{Name: "Codex", State: "limited", Until: until},
			{Name: "Antigravity", State: "limited", Until: until},
		}}},
	}
	for _, sample := range []struct{ id, title, engine string }{
		{"T-128", "更新任务详情", "Codex"},
		{"T-136", "调整队列排序", "Antigravity"},
		{"T-160", "核对项目进度", "Antigravity"},
		{"T-161", "修复验收脚本", ""},
	} {
		runState, reason := "suspended", sample.engine+" 额度不足"
		if sample.engine == "" {
			runState, reason = "failed", "验收脚本执行失败，请查看运行记录"
		}
		data.Tasks = append(data.Tasks, model.Task{ID: sample.id, ProjectID: "demo", Kind: "dev", Title: sample.title, State: "parked", ParkedReason: reason, UpdatedAt: now})
		data.Runs = append(data.Runs, model.Run{ID: "R" + sample.id, TaskID: sample.id, SpaceID: "sp", Engine: sample.engine, State: runState, Kind: "dev", Summary: reason})
	}
	if err := s.Import(data); err != nil {
		t.Fatal(err)
	}
	before := mustInbox(t, s)
	if len(before) != 3 || before[0].Kind != "failure" || before[0].TaskID != "T-161" {
		t.Fatal(before)
	}
	if actions := before[0].Actions; len(actions) != 2 || actions[0].ID != "view" || actions[1].ID != "retry" || !actions[1].Primary {
		t.Fatal(actions)
	}
	for _, it := range before[1:] {
		if it.Kind != "quota" || it.Waiting || it.QuotaTarget == nil {
			t.Fatal(it)
		}
	}
	key := "quota:sp:Antigravity"
	if err := s.DismissInbox(key); err != nil {
		t.Fatal(err)
	}
	after := mustInbox(t, s)
	if len(after) != 3 {
		t.Fatal(after)
	}
	want := map[string][]string{key: {"T-136", "T-160"}, "quota:sp:Codex": {"T-128"}}
	for _, it := range after[1:] {
		ids, ok := want[it.ID]
		if !ok || it.Waiting != (it.ID == key) || len(it.AffectedTasks) != len(ids) {
			t.Fatal(it)
		}
		for i, task := range it.AffectedTasks {
			if task.ID != ids[i] || task.State != "parked" || task.ProjectID != "demo" {
				t.Fatal(task)
			}
		}
		delete(want, it.ID)
	}
	if cs, err := s.Conversations(); err != nil || cs[0].Pending != 2 {
		t.Fatal(cs, err)
	}
	if path := os.Getenv("T164_INBOX_FIXTURE"); path != "" {
		tasks, err := s.Tasks("demo")
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(map[string]any{"tasks": tasks, "before": before, "after": after})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.TaskAction("T-161", "retry"); err != nil {
		t.Fatal(err)
	}
	if items := mustInbox(t, s); len(items) != 2 {
		t.Fatal(items)
	}
	if _, err := s.TaskAction("T-161", "cancel"); err != nil {
		t.Fatal(err)
	}
	if items := mustInbox(t, s); len(items) != 2 {
		t.Fatal(items)
	}
}

// C5. A queued task joins the existing wait without re-opening the alert.
func TestQuotaInboxMembership(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	create := func(title string) string {
		task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	first := create("first")
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(run, err)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota"}); err != nil {
		t.Fatal(err)
	}
	items := mustInbox(t, s)
	if len(items) != 1 || len(items[0].AffectedTasks) != 1 {
		t.Fatal(items)
	}
	key := items[0].ID
	if err := s.DismissInbox(key); err != nil {
		t.Fatal(err)
	}
	second := create("second")
	items = mustInbox(t, s)
	if len(items) != 1 || items[0].ID != key || !items[0].Waiting {
		t.Fatal(items)
	}
	got := items[0].AffectedTasks
	if len(got) != 2 || got[0].ID != first || got[1].ID != second || got[1].State != "ready" {
		t.Fatal(got)
	}
	if err := s.ResetQuota(sp, "Claude Code", "me", 0); err != nil {
		t.Fatal(err)
	}
	if items := mustInbox(t, s); len(items) != 0 {
		t.Fatal(items)
	}
}

// A space heartbeat can clear the limit before the sweep has resumed the task.
func TestInboxSuspendedWithoutActiveLimit(t *testing.T) {
	s := open(t)
	err := s.Import(store.ImportData{
		Projects: []model.Project{{ID: "demo", Name: "demo"}},
		Tasks:    []model.Task{{ID: "T-128", ProjectID: "demo", Kind: "dev", State: "parked", ParkedReason: "Codex 额度不足"}},
		Runs:     []model.Run{{ID: "R-1", TaskID: "T-128", SpaceID: "sp", Engine: "Codex", State: "suspended", Kind: "dev"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	items := mustInbox(t, s)
	if len(items) != 1 || items[0].ID != "quota:sp:Codex" || items[0].QuotaTarget != nil || len(items[0].AffectedTasks) != 1 {
		t.Fatal(items)
	}
}
