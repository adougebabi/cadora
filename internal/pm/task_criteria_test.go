package pm

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

const originalCriteriaCheck = "grep -q Settings web/src/missing.tsx"

func criteriaUpdateFixture(t *testing.T) (*tools, string) {
	t.Helper()
	st, space := opsSetup(t)
	var facts store.RepoFacts
	if err := json.Unmarshal([]byte(`{"target":"main","repositoryPaths":["web/src/pages/settings.tsx","web/src/pages/other.tsx"]}`), &facts); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveCheck(space, "demo", []store.CheckItem{{Key: "read", OK: true}}, []string{"main"}, &facts); err != nil {
		t.Fatal(err)
	}
	task, err := st.CreateTask("demo", store.NewTask{
		Title: "设置页面", Bot: "demo-dev-1",
		Criteria: []model.Criterion{
			{ID: "C1", Text: "入口可访问", Keep: true},
			{ID: "C2", Text: "显示设置"},
			{ID: "C3", Text: "菜单可用"},
		},
		Checks: []model.Check{
			{ID: "c1", HTTP: &model.HTTPCheck{URL: "/health"}, Criteria: []string{"C1"}},
			{ID: "c2", Run: originalCriteriaCheck, Criteria: []string{"C2"}, Timeout: 20},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return toolset(st, "demo", "m-request"), task.ID
}

func criteriaToolArgs(taskID, command string) map[string]any {
	return map[string]any{
		"id": taskID, "reason": "修复设置页路径", "failed_check_id": "c2",
		"criteria": []map[string]string{{"id": "C2", "text": "显示项目设置"}},
		"checks":   []map[string]string{{"id": "c2", "run": command}},
	}
}

// cadora: T-561 C2
func TestUpdateTaskCriteriaRejectsMissingPath(t *testing.T) {
	tl, taskID := criteriaUpdateFixture(t)
	before, err := tl.st.Task(taskID)
	if err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{
		`grep -q 'Settings' "web/src/pages/typo.tsx"`,
		`grep -q -e 'settings/navigation' web/src/pages/settings.tsx && cat ./web/src/pages/typo.tsx`,
	} {
		out := call(t, tl, "update_task_criteria", criteriaToolArgs(taskID, command))
		message, _ := out["error"].(string)
		if !strings.Contains(message, "web/src/pages/typo.tsx") || !strings.Contains(message, "不存在") {
			t.Fatalf("missing path must be reported by name: %v", out)
		}
		after, err := tl.st.Task(taskID)
		if err != nil {
			t.Fatal(err)
		}
		if jsonText(after) != jsonText(before) {
			t.Fatalf("invalid update changed task detail: %s", jsonText(after))
		}
	}
}

// cadora: T-561 C3
func TestUpdateTaskCriteriaRecordsChange(t *testing.T) {
	tl, taskID := criteriaUpdateFixture(t)
	const command = `grep -q 'settings/navigation' './web/src/pages/settings.tsx'`
	out := call(t, tl, "update_task_criteria", criteriaToolArgs(taskID, command))
	if out["updated"] != true {
		t.Fatalf("valid path should pass: %v", out)
	}
	task, err := tl.st.Task(taskID)
	if err != nil {
		t.Fatal(err)
	}
	if len(task.Criteria) != 3 || task.Criteria[0].ID != "C1" || !task.Criteria[0].Keep || task.Criteria[1].ID != "C2" ||
		task.Criteria[1].Text != "显示项目设置" || task.Criteria[2].ID != "C3" || task.Criteria[2].Text != "菜单可用" {
		t.Fatalf("criterion text, order or metadata changed unexpectedly: %+v", task.Criteria)
	}
	if len(task.Checks) != 2 || task.Checks[0].ID != "c1" || task.Checks[1].ID != "c2" ||
		strings.Join(task.Checks[1].Criteria, ",") != "C2" || task.Checks[1].Run != command || task.Checks[1].Timeout != 20 {
		t.Fatalf("check order, association or command incorrect: %+v", task.Checks)
	}

	var detail struct {
		CriteriaChanges []struct {
			ID, By, Reason, SourceMessage string
			At                            int64
			FailedCheck                   model.Check
			Before, After                 struct {
				Criteria []model.Criterion
				Checks   []model.Check
			}
		}
	}
	raw, err := json.Marshal(task)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &detail); err != nil {
		t.Fatal(err)
	}
	if len(detail.CriteriaChanges) != 1 {
		t.Fatalf("expected one audit record: %s", raw)
	}
	change := detail.CriteriaChanges[0]
	if change.ID == "" || change.By != "pm" || change.At <= 0 || change.At != task.UpdatedAt ||
		change.SourceMessage != "m-request" || change.Reason != "修复设置页路径" ||
		change.FailedCheck.ID != "c2" || change.FailedCheck.Run != originalCriteriaCheck {
		t.Fatalf("missing audit attribution or failed check: %+v", change)
	}
	if len(change.Before.Criteria) != 3 || len(change.After.Criteria) != 3 || len(change.Before.Checks) != 2 || len(change.After.Checks) != 2 ||
		change.Before.Criteria[1].Text != "显示设置" || change.After.Criteria[1].Text != "显示项目设置" ||
		change.Before.Checks[1].Run != originalCriteriaCheck || change.After.Checks[1].Run != command {
		t.Fatalf("incorrect audit snapshots: %+v", change)
	}
}
