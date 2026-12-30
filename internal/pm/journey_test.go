package pm

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// A feature split into tasks says how it will be proved as a whole; the person sees that in the draft, and
// the tasks built from it end in the walk.
func TestSplitFeatureNeedsAJourney(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	args := map[string]any{"title": "连接 GitHub", "summary": "分两步做", "tasks": []map[string]any{
		{"title": "授权接口", "side": "后端", "criteria": []string{"当授权时，应保存令牌"}},
		{"title": "回调处理", "side": "后端", "criteria": []string{"当回调时，应显示已连接"}},
	}}
	if res := call(t, tl, "propose_tasks", args); res["error"] == nil || !strings.Contains(res["error"].(string), "journey") {
		t.Fatalf("no journey asked for: %v", res)
	}
	args["journey"] = map[string]any{"text": "点连接 → 授权 → 看到已连接", "needs": []string{"GitHub App 的 Client ID"}}
	if res := call(t, tl, "propose_tasks", args); res["error"] != nil {
		t.Fatalf("propose: %v", res)
	}
	ms, _ := st.Messages("pm:demo")
	if j, _ := ms[0].Body["journey"].(map[string]any); j == nil || !strings.Contains(ms[0].Body["detail"].(string), "GitHub App 的 Client ID") {
		t.Fatalf("the draft does not show the journey: %+v", ms[0].Body)
	}
	if res := call(t, tl, "confirm_draft", map[string]any{}); res["error"] != nil {
		t.Fatalf("confirm: %v", res)
	}
	tasks, _ := st.Tasks("demo")
	for _, x := range tasks {
		if x.Kind == "investigate" && len(x.Deps) == 2 && strings.Contains(x.Brief, "看到已连接") {
			return
		}
	}
	t.Fatalf("no walk was created: %+v", tasks)
}

// Quoting a discussion's answer goes on with the discussion; PM's model is not asked.
func TestQuotingADiscussionGoesToThePlanBot(t *testing.T) {
	st, _ := opsSetup(t)
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "reader", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate}})
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", sp)
	if _, err := st.AddBoundBot("demo", "plan", "方案", sp, "claude"); err != nil {
		t.Fatal(err)
	}
	first, _ := st.PostMessage("pm:demo", "user", "text", map[string]any{"text": "为什么总是这样？"})
	res := call(t, toolset(st, "demo", first.ID), "start_discussion", map[string]any{"question": "为什么总是这样？"})
	id, _ := res["id"].(string)
	if id == "" {
		t.Fatalf("start_discussion: %v", res)
	}
	run, err := st.NextRun(sp)
	if err != nil || run == nil || run.TaskID != id {
		x, _ := st.Task(id)
		t.Fatalf("run: %v %+v; task %+v", err, run, x)
	}
	st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Investigation: &model.Investigation{Conclusion: "没人验整个功能"}})
	var card string
	ms, _ := st.Messages("pm:demo")
	for _, m := range ms {
		if m.Kind == "investigation" && m.Body["discuss"] == true {
			card = m.ID
		}
	}
	if card == "" {
		t.Fatalf("no answer card: %+v", ms)
	}
	reply, err := st.PostUserReply("pm:demo", "那该先改哪里？", "", nil, card)
	if err != nil {
		t.Fatal(err)
	}
	before, _ := st.Messages("pm:demo")
	a := New(st, provider.Mock{})
	a.Handle(reply)
	a.Wait()
	task, _ := st.Task(id)
	if task.State != "ready" || !strings.Contains(task.Brief, "那该先改哪里？") {
		t.Fatalf("not handed on: %+v", task)
	}
	after, _ := st.Messages("pm:demo")
	for _, m := range after[len(before):] {
		if m.Author == "pm" && m.Kind == "text" {
			t.Fatalf("PM answered as well: %+v", m)
		}
	}
}

func TestReportEffort(t *testing.T) {
	for key, want := range map[string]string{"triage:merge_failed": effortThink, "stall:x": effortThink, "prototype:P-1": effortTalk, "done": effortNone} {
		if got := reportEffort([]*store.Report{{Key: "done"}, {Key: key}}); got != want {
			t.Errorf("%s: %q, want %q", key, got, want)
		}
	}
}
