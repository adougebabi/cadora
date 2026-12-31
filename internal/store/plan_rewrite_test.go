package store_test

import (
	"database/sql"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func planRewriteSetup(t *testing.T) (*store.Store, string) {
	t.Helper()
	s, _, _, _ := spaceSetup(t)
	code, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := s.JoinSpace(code, "planner", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddBoundBot("demo", "plan", "方案", sp, "claude"); err != nil {
		t.Fatal(err)
	}
	return s, sp
}

func nextPlanRun(t *testing.T, s *store.Store, sp, taskID string) *store.RunSpec {
	t.Helper()
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Kind != "plan" || run.TaskID != taskID {
		t.Fatalf("plan run for %s: %+v, %v", taskID, run, err)
	}
	return run
}

func deliverPlan(t *testing.T, s *store.Store, sp, title string, plan *model.TechPlan) (taskID, cardID string) {
	t.Helper()
	task, err := s.CreatePlanTask("demo", store.NewPlan{Title: title, Brief: "需求原文"})
	if err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, task.ID)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: plan}); err != nil {
		t.Fatal(err)
	}
	msgs, _, err := s.MessagesPage("pm:demo", 20, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, msg := range msgs {
		if msg.Kind == "result" && msg.Body["taskId"] == task.ID {
			return task.ID, msg.ID
		}
	}
	t.Fatalf("missing PM plan card for %s", task.ID)
	return "", ""
}

func rewriteAnswerID(t *testing.T, brief, label string) int64 {
	t.Helper()
	match := regexp.MustCompile(`回答 (\d+)（[^\n]+）\n` + regexp.QuoteMeta(label)).FindStringSubmatch(brief)
	if match == nil {
		t.Fatalf("missing answer %q in %s", label, brief)
	}
	id, err := strconv.ParseInt(match[1], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestPlanRewriteCarriesAnswer(t *testing.T) {
	s, sp := planRewriteSetup(t)
	plan := samplePlan()
	plan.Questions = []model.PlanQuestion{{Question: "怎么迁移？", Options: []model.PlanOption{{Label: "分批"}}}}
	id, _ := deliverPlan(t, s, sp, "迁移", plan)
	const dm = "  私聊原文：确认分批，\n每批 20 条。  "
	if _, err := s.PostUserMessage("pm:demo", dm, ""); err != nil {
		t.Fatal(err)
	}
	const card = "  卡片原文：只在凌晨执行。  "
	const note = "保留原始数据。"
	if _, err := s.RevisePlanWithAnswers(id, 1, note, []store.PlanCardAnswer{{Question: 1, Text: card}}); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, id)
	for _, original := range []string{dm, card, note} {
		rewriteAnswerID(t, run.Brief, original)
	}
	if !strings.Contains(run.Brief, "怎么迁移？") || !strings.Contains(run.Brief, "对应 v1:q1") {
		t.Fatalf("missing question context: %s", run.Brief)
	}
	const late = "领取运行后才发出的回答"
	if _, err := s.PostUserMessage("pm:demo", late, ""); err != nil {
		t.Fatal(err)
	}
	result := samplePlan()
	result.AnswerOutcomes = []model.PlanAnswerOutcome{
		outcome(rewriteAnswerID(t, run.Brief, dm), "approach 第 1 段"),
		outcome(rewriteAnswerID(t, run.Brief, card), "approach 第 1 段", "v1:q1"),
		outcome(rewriteAnswerID(t, run.Brief, note), "approach 第 1 段"),
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: result}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RevisePlan(id, ""); err != nil {
		t.Fatalf("finishing should only require dispositions for the dispatched answers: %v", err)
	}
	run = nextPlanRun(t, s, sp, id)
	for _, original := range []string{dm, card, note, late} {
		rewriteAnswerID(t, run.Brief, original)
	}
}

func TestPlanRewriteNoRepeatQuestion(t *testing.T) {
	s, sp := planRewriteSetup(t)
	plan := samplePlan()
	plan.Questions = []model.PlanQuestion{
		{Question: "什么时候同步？", Options: []model.PlanOption{{Label: "夜间"}}},
		{Question: "失败时要重试吗？", Options: []model.PlanOption{{Label: "重试"}}},
		{Question: "保留多少历史记录？", Options: []model.PlanOption{{Label: "30 天"}}},
	}
	id, _ := deliverPlan(t, s, sp, "同步", plan)
	const dm = "同步失败后重试一次。"
	if _, err := s.PostUserMessage("pm:demo", dm, ""); err != nil {
		t.Fatal(err)
	}
	const card = "凌晨 1 点同步"
	if _, err := s.RevisePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: card}}); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, id)
	if !strings.Contains(run.Brief, "包括换一种说法") {
		t.Fatal("bot must be instructed to avoid paraphrasing an answered question")
	}
	next := samplePlan()
	next.Questions = append([]model.PlanQuestion(nil), plan.Questions...)
	next.Questions[0].Question = "什么时候同步 ?"
	adopted, declined := true, false
	next.AnswerOutcomes = []model.PlanAnswerOutcome{
		{AnswerID: rewriteAnswerID(t, run.Brief, dm), AnsweredQuestions: []string{"v1:q2"}, Adopted: &adopted, Applied: "approach 第 1 段"},
		{AnswerID: rewriteAnswerID(t, run.Brief, card), AnsweredQuestions: []string{"v1:q1"}, Adopted: &declined},
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	task, err := s.Task(id)
	if err != nil || task.Plan.Version != 1 || !strings.Contains(task.LastReport, "缺少未采纳的原因") {
		t.Fatalf("rewrite missing a reason should be retried: %+v, %v", task, err)
	}
	run = nextPlanRun(t, s, sp, id)
	const reason = "凌晨 1 点与备份窗口冲突，改为凌晨 3 点。"
	next.AnswerOutcomes[1].Reason = reason
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	task, err = s.Task(id)
	if err != nil || task.Plan.Version != 2 {
		t.Fatalf("missing rewritten plan: %+v, %v", task, err)
	}
	questions := task.Plan.Plan.Questions
	if len(questions) != 1 || questions[0].Question != plan.Questions[2].Question {
		t.Fatalf("rewritten questions: %+v", questions)
	}
	outcome := task.Plan.Plan.AnswerOutcomes[1]
	if outcome.Reason != reason || outcome.Text != card {
		t.Fatalf("declined answer not explained: %+v", outcome)
	}
}

func TestPlanRewriteNoAnswer(t *testing.T) {
	s, sp := planRewriteSetup(t)
	if _, err := s.PostUserMessage("pm:demo", "这是方案发出前的需求", ""); err != nil {
		t.Fatal(err)
	}
	id, _ := deliverPlan(t, s, sp, "收藏", samplePlan())
	if _, err := s.RevisePlan(id, " \n "); err == nil {
		t.Fatal("a blank rewrite with no answer waiting must be refused")
	}
	task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏二", Brief: "需求原文"})
	if err != nil {
		t.Fatal(err)
	}
	id = task.ID
	run := nextPlanRun(t, s, sp, id)
	if run.PlanAnswerThrough != 0 || strings.Contains(run.Brief, "用户对本方案的回答") ||
		strings.Contains(run.Brief, "方案发出前的需求") || strings.Contains(run.Brief, "answer_outcomes") {
		t.Fatalf("unexpected answer context: %s", run.Brief)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: samplePlan()}); err != nil {
		t.Fatal(err)
	}
	task, err = s.Task(id)
	if err != nil || task.Plan.Version != 1 || task.State != "awaiting_approval" {
		t.Fatalf("plan without answers did not complete: %+v, %v", task, err)
	}
}

func TestPlanRewriteIsolatedPerPlan(t *testing.T) {
	s, sp := planRewriteSetup(t)
	first, firstCard := deliverPlan(t, s, sp, "方案甲", samplePlan())
	const firstText, secondText = "只给方案甲的回答", "只给方案乙的回答"
	if _, err := s.PostUserMessage("pm:demo", firstText, ""); err != nil {
		t.Fatal(err)
	}
	second, _ := deliverPlan(t, s, sp, "方案乙", samplePlan())
	if _, err := s.PostUserMessage("pm:demo", secondText, ""); err != nil {
		t.Fatal(err)
	}
	const firstQuoted = "引用方案甲的补充"
	if _, err := s.PostUserReply("pm:demo", firstQuoted, "", nil, firstCard); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		id   string
		want []string
		skip []string
	}{
		{first, []string{firstText, firstQuoted}, []string{secondText}},
		{second, []string{secondText}, []string{firstText, firstQuoted}},
	} {
		if _, err := s.RevisePlan(tc.id, ""); err != nil {
			t.Fatal(err)
		}
		run := nextPlanRun(t, s, sp, tc.id)
		result := samplePlan()
		adopted := true
		for _, text := range tc.want {
			result.AnswerOutcomes = append(result.AnswerOutcomes, model.PlanAnswerOutcome{AnswerID: rewriteAnswerID(t, run.Brief, text), Adopted: &adopted, Applied: "approach 第 1 段"})
		}
		for _, text := range tc.skip {
			if strings.Contains(run.Brief, text) {
				t.Fatalf("%s included another plan's answer %q", tc.id, text)
			}
		}
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: result}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPlanRewriteMigratesExistingAnswers(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`
		DROP TABLE plan_answers;
		INSERT INTO projects(id,name,settings,created) VALUES('demo','Demo','{}',1);
		INSERT INTO tasks(id,project_id,kind,title,state,updated) VALUES
			('T-1','demo','plan','甲','awaiting_approval',1),
			('T-2','demo','plan','乙','awaiting_approval',2);
		INSERT INTO plans(task_id,version,content,feedback,created) VALUES
			('T-1',1,'{}','旧的卡片意见',1), ('T-2',1,'{}','',2);
		INSERT INTO messages(id,conversation_id,author,kind,at,body,reply_to) VALUES
			('m1','pm:demo','pm','result',1,'{"taskId":"T-1","headline":"T-1 甲 方案 v1 好了：等你确认","outcome":"info"}',''),
			('m2','pm:demo','user','text',1,'{"text":"甲的私聊原文"}',''),
			('m3','pm:demo','pm','result',2,'{"taskId":"T-2","headline":"T-2 乙 方案 v1 好了：等你确认","outcome":"info"}',''),
			('m4','pm:demo','user','text',2,'{"text":"乙的私聊原文"}',''),
			('m5','pm:demo','user','text',2,'{"text":"引用甲的私聊原文"}','m1');
	`); err != nil {
		t.Fatal(err)
	}
	for pass := range 2 {
		// Replay on a copy of the upgraded database so the migration can take its own backup.
		if pass == 1 {
			path = filepath.Join(t.TempDir(), "replay.db")
			if _, err := db.Exec("VACUUM INTO ?", path); err != nil {
				t.Fatal(err)
			}
			db, err = sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
		}
		if _, err := db.Exec("PRAGMA user_version=71"); err != nil {
			t.Fatal(err)
		}
		s, err := store.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		want := map[string]string{"旧的卡片意见": "T-1", "甲的私聊原文": "T-1", "引用甲的私聊原文": "T-1", "乙的私聊原文": "T-2"}
		rows, err := db.Query("SELECT task_id,text FROM plan_answers")
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var taskID, text string
			if err := rows.Scan(&taskID, &text); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			if want[text] != taskID {
				rows.Close()
				t.Fatalf("unexpected or duplicate answer %q for %s", text, taskID)
			}
			delete(want, text)
		}
		rows.Close()
		if err := rows.Err(); err != nil || len(want) != 0 {
			t.Fatalf("missing migrated answers: %v (%v)", want, err)
		}
	}
}
