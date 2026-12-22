package pm_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

func deliverTestPlan(t *testing.T, st *store.Store, sp, title string) string {
	t.Helper()
	task, err := st.CreatePlanTask("demo", store.NewPlan{Title: title, Brief: "需求原文"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := st.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID {
		t.Fatalf("plan run: %+v %v", run, err)
	}
	plan := &model.TechPlan{Summary: "加一张表", Approach: "新表",
		Tasks:     []model.PlanTask{{Title: "建表", Brief: "建表", Criteria: []string{"当迁移跑完时，应有表"}, Checks: []model.PlanCheck{{Criterion: 1, Run: "go test ./internal/store"}}}},
		Questions: []model.PlanQuestion{{Question: "怎么迁移？", Options: []model.PlanOption{{Label: "分批"}}}}}
	if err := st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: plan}); err != nil {
		t.Fatal(err)
	}
	return task.ID
}

// C2: the plan bot has two plans waiting; "@方案 bot" quoting the older plan card is about the older plan.
func TestNoteToPlanBotFollowsQuotedCard(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "planner", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", sp)
	bot, err := st.AddBoundBot("demo", "plan", "方案", sp, "claude")
	if err != nil {
		t.Fatal(err)
	}
	older := deliverTestPlan(t, st, sp, "迁移")
	newer := deliverTestPlan(t, st, sp, "缓存")

	ms, _ := st.Messages("group:demo")
	var card string
	for _, m := range ms {
		if m.Kind == "result" && m.Body["taskId"] == older {
			card = m.ID
		}
	}
	if card == "" {
		t.Fatal("missing older plan card in the group")
	}
	m, err := st.PostUserReply("group:demo", "按分批来", bot.ID, nil, card)
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(m)
	a.Wait()
	reply := last(st, "group:demo")
	if reply["taskId"] != older || !strings.Contains(reply["text"].(string), older+" 方案 v1 的回复") {
		t.Fatalf("reply = %v", reply)
	}
	for _, id := range []string{older, newer} {
		task, _ := st.Task(id)
		if strings.Contains(task.Brief, "按分批来") {
			t.Fatalf("%s brief got the reply as a note: %s", id, task.Brief)
		}
	}

	// Unquoted, two waiting plans: PM asks for the card instead of guessing.
	say(t, st, a, "group:demo", "都按推荐来", bot.ID)
	reply = last(st, "group:demo")
	if text, _ := reply["text"].(string); !strings.Contains(text, "引用对应的方案卡") || !strings.Contains(text, older) || !strings.Contains(text, newer) {
		t.Fatalf("reply = %v", reply)
	}
}
