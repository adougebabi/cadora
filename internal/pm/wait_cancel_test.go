package pm

import (
	"slices"
	"strings"
	"testing"

	"cadora/internal/store"
)

// A task blocked by a bug waits for the fix task and carries on after it, keeping what it made.
func TestTaskWaitsForFix(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, _ := st.CreateTask("demo", store.NewTask{Title: "设计设置页", Bot: "demo-dev-1"})
	fix, _ := st.CreateTask("demo", store.NewTask{Title: "放开方案 bot 的 bash", Bot: "demo-dev-1"})
	if _, err := st.TaskActionWithReason(task.ID, "pause", "pm", ""); err != nil {
		t.Fatal(err)
	}
	res := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "wait", "wait_for": fix.ID})
	if res["error"] != nil {
		t.Fatalf("wait = %v", res)
	}
	got, _ := st.Task(task.ID)
	if !slices.Contains(got.Deps, fix.ID) || got.State == "paused" {
		t.Fatalf("after wait: deps=%v state=%s", got.Deps, got.State)
	}
	if res := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "wait"}); res["error"] == nil {
		t.Fatal("wait without wait_for must fail")
	}
}

// PM cannot cancel a task that already made something unless he asked for it in his own words.
func TestCancelWithOutputNeedsHisWords(t *testing.T) {
	st, sp := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, _ := st.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1"})
	run, err := st.NextRun(sp)
	if err != nil || run == nil {
		t.Fatalf("no run: %v", err)
	}
	if err := st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, BranchFiles: []string{"a.go"}}); err != nil {
		t.Fatal(err)
	}
	res := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "cancel"})
	if e, _ := res["error"].(string); !strings.Contains(e, "wait") {
		t.Fatalf("cancel went through: %v", res)
	}
	if res := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "cancel", "user_said": "导出不做了"}); res["error"] == nil {
		t.Fatal("words he never said let it through")
	}
	st.PostMessage("pm:demo", "user", "text", map[string]any{"text": "导出不做了，取消掉"})
	if res := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "cancel", "user_said": "导出不做了"}); res["error"] != nil {
		t.Fatalf("his words did not let it through: %v", res)
	}
}
