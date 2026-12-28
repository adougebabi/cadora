package pm

import (
	"strings"
	"testing"
)

// cadora: T-801 C3
// Every PM tool that takes a task number refuses another project's: a readable error naming the number,
// and nothing changes — also when the number is only the origin of a rule or the subject of a question.
func TestPMToolsRefuseOtherProjectsTasks(t *testing.T) {
	st, mine, theirs := twoProjects(t)
	tl := toolset(st, "demo", "")
	tl.vision = true
	before, err := st.Task(theirs)
	if err != nil {
		t.Fatal(err)
	}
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
		{"set_deps", map[string]any{"id": mine, "deps": []string{theirs}}},
		{"update_task_criteria", map[string]any{"id": theirs, "failed_check_id": "c1", "reason": "x", "criteria": []map[string]any{{"id": "C1", "text": "改掉"}}}},
		{"reassign_task", map[string]any{"id": theirs, "bot": "auto"}},
		{"task_action", map[string]any{"id": theirs, "action": "cancel"}},
		{"task_action", map[string]any{"id": mine, "action": "wait", "wait_for": theirs}},
		{"sign_merge", map[string]any{"id": theirs, "verdict": "merge", "summary": "x"}},
		{"revert_merged", map[string]any{"id": theirs, "reason": "x"}},
		{"review_prototype", map[string]any{"id": theirs, "verdict": "back", "summary": "x", "notes": notes}},
		{"send_back", map[string]any{"id": theirs, "agreed": "打回", "notes": notes}},
		{"start_investigation", map[string]any{"question": "接着查日志", "follow_up": theirs}},
		{"ask_decision", map[string]any{"task_id": theirs, "question": "取消它吗", "situation": "x", "options": options}},
		{"propose_knowledge", map[string]any{"path": "specs/scope.md", "content": "# 范围\n\n只看本项目。", "reason": "x", "task_id": theirs}},
	} {
		res := call(t, tl, c.tool, c.args)
		if msg, _ := res["error"].(string); !strings.Contains(msg, theirs) {
			t.Errorf("%s with another project's task = %v, want an error naming %s", c.tool, res, theirs)
		}
	}
	after, err := st.Task(theirs)
	if err != nil || after.State != before.State || after.UpdatedAt != before.UpdatedAt || after.BotID != before.BotID {
		t.Fatalf("other project's task changed: %+v -> %+v %v", before, after, err)
	}
	if ds, err := st.DecisionsFor("demo", "open"); err != nil || len(ds) != 0 {
		t.Errorf("a refused question was still asked: %+v %v", ds, err)
	}
	if ps, err := st.ProposalsFor("demo", "open"); err != nil || len(ps) != 0 {
		t.Errorf("a refused proposal was still made: %+v %v", ps, err)
	}

	// A question about nothing in particular still goes out, without the other project's task in it.
	res := call(t, tl, "ask_decision", map[string]any{"question": "先做 " + theirs + " 还是 " + mine, "situation": "改造另一个项目的结算页面在跑", "options": options})
	if res["error"] != nil {
		t.Fatalf("ask_decision = %v", res)
	}
	items, err := st.InboxFor("demo")
	if err != nil {
		t.Fatal(err)
	}
	raw := jsonText(items)
	if strings.Contains(raw, theirs) || strings.Contains(raw, "结算页面") || !strings.Contains(raw, mine) {
		t.Errorf("inbox = %s", raw)
	}
}
