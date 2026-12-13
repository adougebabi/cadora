package pm

import (
	"testing"

	"cadora/internal/model"
)

func TestDirectDraftCards(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	_, bot := tl.pickDev("")
	out, _ := tl.run("propose_tasks", `{"summary":"拆成两项","tasks":[{"title":"提供接口","side":"后端","criteria":["甲"," "]},{"title":"展示列表","side":"前端","criteria":["乙","丙"]}]}`)
	ms, err := st.Messages("pm:demo")
	if err != nil || len(ms) != 2 {
		t.Fatalf("%v: %s %+v", err, out, ms)
	}
	draft := ms[0].Body
	tasks := draft["tasks"].([]any)
	id := draft["decisionId"].(string)
	if draft["summary"] != "拆成两项" || draft["criteriaCount"] != float64(3) || draft["question"] != ms[1].Body["question"] || ms[1].Body["draftId"] != ms[0].ID || len(tasks) != 2 || draft["options"].([]any)[0].(map[string]any)["recommended"] != true {
		t.Fatal(draft)
	}
	for i, side := range []string{"后端", "前端"} {
		task := tasks[i].(map[string]any)
		if task["side"] != side || task["botName"] != bot || task["title"] != []string{"提供接口", "展示列表"}[i] {
			t.Fatal(task)
		}
	}
	d, err := st.Decide(id, "build")
	if err != nil || d.ChosenLabel != "按这个建" || len(d.Options) != 0 {
		t.Fatalf("%+v %v", d, err)
	}
	result := call(t, tl, "confirm_draft", map[string]any{})
	created := result["created"].([]any)
	ms, _ = st.Messages("pm:demo")
	for _, m := range ms[:2] {
		b := m.Body
		if b["chosenLabel"] != "按这个建" || b["chosenAt"] != float64(d.ChosenAt) || len(b["options"].([]any)) != 0 || len(b["taskIds"].([]any)) != 2 {
			t.Fatal(b)
		}
		for i, c := range created {
			if b["taskIds"].([]any)[i] != c.(map[string]any)["ID"] || b["botNames"].([]any)[i] != bot {
				t.Fatal(b)
			}
		}
	}
}

func TestDirectPMDecision(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{"title": "更新列表", "criteria": []string{"能更新"}}}})
	task := res["created"].([]any)[0].(map[string]any)
	q := call(t, tl, "ask_decision", map[string]any{"task_id": task["ID"], "question": "要继续吗？", "situation": "还有一项", "options": []model.Option{{Label: "继续", Detail: "现在处理", Recommended: true}, {Label: "暂停"}}})
	id := q["id"].(string)
	card := func() map[string]any {
		ms, _ := st.Messages("pm:demo")
		for _, m := range ms {
			if m.Body["decisionId"] == id {
				return m.Body
			}
		}
		t.Fatal(ms)
		return nil
	}
	b := card()
	opt := b["options"].([]any)[0].(map[string]any)
	if b["taskId"] != task["ID"] || b["situation"] != "还有一项" || b["question"] != "要继续吗？" || opt["detail"] != "现在处理" || opt["recommended"] != true {
		t.Fatal(b)
	}
	other, err := st.PostMessage("pm:demo", "dev", "decision", map[string]any{"decisionId": id, "options": []model.Option{{ID: "o1", Label: "原样"}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Decide(id, "o1"); err != nil {
		t.Fatal(err)
	}
	b = card()
	if b["chosenLabel"] != "继续" || b["chosenAt"].(float64) <= 0 || b["taskIds"].([]any)[0] != task["ID"] || b["botNames"].([]any)[0] != task["Bot"] || len(b["options"].([]any)) != 0 {
		t.Fatal(b)
	}
	ms, _ := st.Messages("pm:demo")
	for _, m := range ms {
		if m.ID == other.ID && (m.Body["chosen"] != nil || len(m.Body["options"].([]any)) != 1) {
			t.Fatal(m)
		}
	}
}
