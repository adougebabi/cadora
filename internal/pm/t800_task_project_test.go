package pm

import (
	"strings"
	"testing"
)

// cadora: T-800 C2
// To a project's PM another project's task does not exist: no tool reads it, changes its dependencies or
// criteria, sends it back, reviews its prototype or asks a decision about it.
func TestPMCannotReachOtherProjectsTasks(t *testing.T) {
	st, mine, theirs := twoProjects(t)
	tl := toolset(st, "demo", "")
	tl.vision = true
	notes := []map[string]any{{"category": "visual", "text": "不对"}}
	options := []map[string]any{{"label": "取消", "recommended": true}, {"label": "继续"}}
	for _, c := range []struct {
		tool string
		args map[string]any
	}{
		{"get_task", map[string]any{"id": theirs}},
		{"task_runs", map[string]any{"id": theirs}},
		{"task_log", map[string]any{"id": theirs}},
		{"view_prototype", map[string]any{"task_id": theirs}},
		{"view_evidence", map[string]any{"task_id": theirs}},
		{"move_task", map[string]any{"id": theirs, "top": true}},
		{"set_deps", map[string]any{"id": theirs, "deps": []string{}}},
		{"reassign_task", map[string]any{"id": theirs, "bot": "auto"}},
		{"task_action", map[string]any{"id": theirs, "action": "cancel"}},
		{"sign_merge", map[string]any{"id": theirs, "verdict": "merge"}},
		{"revert_merged", map[string]any{"id": theirs, "reason": "x"}},
		{"review_prototype", map[string]any{"id": theirs, "verdict": "back", "summary": "x", "notes": notes}},
		{"send_back", map[string]any{"id": theirs, "agreed": "打回", "notes": notes}},
		{"ask_decision", map[string]any{"task_id": theirs, "question": "取消它吗", "situation": "x", "options": options}},
	} {
		res := call(t, tl, c.tool, c.args)
		if msg, _ := res["error"].(string); msg != "没有任务 "+theirs {
			t.Errorf("%s on another project's task: %v", c.tool, res)
		}
	}
	if res := call(t, tl, "update_task_criteria", map[string]any{"id": theirs, "failed_check_id": "c1", "reason": "x"}); res["error"] == nil {
		t.Errorf("update_task_criteria on another project's task: %v", res)
	}
	if res := call(t, tl, "set_deps", map[string]any{"id": mine, "deps": []string{theirs}}); res["error"] == nil {
		t.Errorf("own task may not wait for another project's: %v", res)
	}
	if out, _ := tl.run("list_tasks", "{}"); strings.Contains(out, theirs) || !strings.Contains(out, mine) {
		t.Errorf("list_tasks = %s", out)
	}
	got, err := st.Task(theirs)
	if err != nil || got.ProjectID != "other" || got.State != "developing" {
		t.Fatalf("%s was changed: %+v %v", theirs, got, err)
	}
}
