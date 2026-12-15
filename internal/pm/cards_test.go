package pm

import (
	"reflect"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
)

func TestDirectDraftCards(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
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
		want := "自动分派"
		if i == 1 {
			bots, _ := st.Bots("demo")
			for _, bot := range bots {
				if bot.Role == "design" && bot.Enabled && bot.EngineKey != "" {
					want = bot.Name
					break
				}
			}
		}
		if task["side"] != side || task["botName"] != want || task["title"] != []string{"提供接口", "展示列表"}[i] {
			t.Fatal(task)
		}
	}
	_, bot := tl.pickDev("")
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

func TestConfirmThreePendingDraftsByDecision(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	tl := toolset(st, "demo", "")
	titles := []string{"导出账单", "修复头像上传", "增加夜间模式"}
	var ids []string
	for _, title := range titles {
		res := call(t, tl, "propose_tasks", map[string]any{"summary": title, "tasks": []map[string]any{{"title": title, "criteria": []string{"能正常使用"}}}})
		ids = append(ids, res["decision"].(string))
	}
	check := func(n int) {
		t.Helper()
		tasks, err := st.Tasks("demo")
		if err != nil || len(tasks) != n {
			t.Fatalf("after %d confirmations: %v %+v", n, err, tasks)
		}
		created := map[string]string{}
		for _, task := range tasks {
			created[task.Title] = task.ID
		}
		ms, err := st.Messages("pm:demo")
		if err != nil {
			t.Fatal(err)
		}
		for i, id := range ids {
			b := ms[2*i].Body
			if b["decisionId"] != id {
				t.Fatal(b)
			}
			if i < n {
				if taskID := created[titles[i]]; taskID == "" || b["draftState"] != "created" || !reflect.DeepEqual(b["taskIds"], []any{taskID}) {
					t.Fatalf("%s: %+v tasks=%v", id, b, created)
				}
			} else if b["draftState"] != "open" || b["chosen"] != nil || len(b["options"].([]any)) != 2 {
				t.Fatalf("changed pending %s: %+v", id, b)
			}
		}
	}
	check(0)
	for i, id := range ids {
		_, reply, err := st.DecideWithReplyAs(id, "build", "")
		if err != nil || reply == nil {
			t.Fatalf("%s: %v", id, err)
		}
		a.Handle(reply)
		a.Wait()
		check(i + 1)
		if _, again, err := st.DecideWithReplyAs(id, "build", ""); err == nil || again != nil {
			t.Fatalf("accepted duplicate %s", id)
		}
		a.Handle(reply)
		a.Wait()
		check(i + 1)
	}
}

func TestGroupDraftConfirmedFromPMCard(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	tl := toolset(st, "demo", "")
	tl.conv = "group:demo"
	res := call(t, tl, "propose_tasks", map[string]any{"summary": "导出账单", "tasks": []map[string]any{{"title": "导出账单", "criteria": []string{"能正常使用"}}}})
	id := res["decision"].(string)
	_, reply, err := st.DecideWithReply(id, "build")
	if err != nil || reply == nil {
		t.Fatalf("%s: %v", id, err)
	}
	a.Handle(reply)
	a.Wait()
	tasks, err := st.Tasks("demo")
	if err != nil || len(tasks) != 1 || tasks[0].Title != "导出账单" {
		t.Fatalf("%v %+v", err, tasks)
	}
	ms, err := st.Messages(tl.conv)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range ms {
		if m.ID == res["draft"] && m.Body["draftState"] == "created" && reflect.DeepEqual(m.Body["taskIds"], []any{tasks[0].ID}) {
			return
		}
	}
	t.Fatalf("missing completed group draft %s", id)
}

func TestDraftDecisionReplyCarriesOwnID(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	var ids []string
	for _, title := range []string{"导出账单", "修复头像上传", "增加夜间模式"} {
		res := call(t, tl, "propose_tasks", map[string]any{"summary": title, "tasks": []map[string]any{{"title": title, "criteria": []string{"能正常使用"}}}})
		ids = append(ids, res["decision"].(string))
	}
	// Click the first draft with "build" and the second draft with "edit" while the third (newest) stays open.
	_, replyBuild, err := st.DecideWithReplyAs(ids[0], "build", "")
	if err != nil || replyBuild == nil {
		t.Fatalf("decide build %s: %v", ids[0], err)
	}
	wantBuild := ids[0] + " 选了「按这个建」"
	if replyBuild.Body["text"] != wantBuild || replyBuild.Body["decisionId"] != ids[0] {
		t.Fatalf("pm build reply = %+v, want %q", replyBuild.Body, wantBuild)
	}
	_, replyEdit, err := st.DecideWithReplyAs(ids[1], "edit", "")
	if err != nil || replyEdit == nil {
		t.Fatalf("decide edit %s: %v", ids[1], err)
	}
	wantEdit := ids[1] + " 选了「我再改改」"
	if replyEdit.Body["text"] != wantEdit || replyEdit.Body["decisionId"] != ids[1] {
		t.Fatalf("pm edit reply = %+v, want %q", replyEdit.Body, wantEdit)
	}
	// Group chat echoes also carry each clicked draft's own ID, not the latest draft (ids[2]).
	groupMsgs, err := st.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	var gotGroup []string
	for _, m := range groupMsgs {
		if m.Author == "user" {
			if txt, _ := m.Body["text"].(string); txt != "" {
				gotGroup = append(gotGroup, txt)
			}
		}
	}
	if !reflect.DeepEqual(gotGroup, []string{wantBuild, wantEdit}) {
		t.Fatalf("group user replies = %v, want [%q %q]", gotGroup, wantBuild, wantEdit)
	}
}
