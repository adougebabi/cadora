package api_test

// cadora: T-897 C3

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// TestPlanDetailRoundsIncludesAllVersions verifies GET /api/v1/tasks/{id} returns every plan
// round written for a multi-round plan task, including v1's approach/questions, v2's questions,
// the supplement explaining how v1's reply was applied, and v2's rewritten approach.
func TestPlanDetailRoundsIncludesAllVersions(t *testing.T) {
	c := queueClient(t)
	code, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := c.store.JoinSpace(code, "planner", 1, nil, store.Detected{
		OS:       "linux",
		Engines:  []string{"claude"},
		Features: []string{store.FeaturePlan},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.AddBoundBot("demo", "plan", "方案", sp, "claude"); err != nil {
		t.Fatal(err)
	}

	task, err := c.store.CreatePlanTask("demo", store.NewPlan{
		Title: "多轮方案详情接口测试",
		Brief: "需要经过两轮讨论并重写方案",
	})
	if err != nil {
		t.Fatal(err)
	}

	v1Approach := "第一轮方案正文：暂定两种存储位置，待拍板后落库。"
	v1Question := "第一轮的疑问：记录放在哪张表？"
	run1, err := c.store.NextRun(sp)
	if err != nil || run1 == nil || run1.TaskID != task.ID {
		t.Fatalf("next run 1: %+v, %v", run1, err)
	}
	if err := c.store.FinishRun(sp, run1.RunID, store.RunResult{
		Outcome: "succeeded",
		Plan: &model.TechPlan{
			Journey:  &model.Journey{Text: "打开方案详情 → 查看第 1 轮正文 → 提交答复"},
			Summary:  "第一轮方案摘要",
			Approach: v1Approach,
			Tasks: []model.PlanTask{{
				Title:    "实现基础写入接口",
				Brief:    "先定义接口结构",
				Size:     "medium",
				Criteria: []string{"当写入接口被调用时，应返回成功"},
				Checks:   []model.PlanCheck{{Criterion: 1, Run: "go test ./internal/api -run TestPlanDetailRoundsIncludesAllVersions"}},
			}},
			Questions: []model.PlanQuestion{{
				Question: v1Question,
				Options: []model.PlanOption{
					{Label: "单独建表", Recommended: true},
					{Label: "复用主表"},
				},
			}},
		},
	}); err != nil {
		t.Fatal(err)
	}

	v1Reply := "单独建表，不动主表"
	status, fbBody, _ := c.do("POST", "/api/v1/tasks/"+task.ID+"/feedback",
		`{"planVersion":1,"answers":[{"question":1,"text":"`+v1Reply+`"}]}`)
	if status != http.StatusOK {
		t.Fatalf("POST feedback = %d %v", status, fbBody)
	}

	run2, err := c.store.NextRun(sp)
	if err != nil || run2 == nil || run2.TaskID != task.ID {
		t.Fatalf("next run 2: %+v, %v", run2, err)
	}
	match := regexp.MustCompile(`回答 (\d+)（[^\n]+）\n` + regexp.QuoteMeta(v1Reply)).FindStringSubmatch(run2.Brief)
	if match == nil {
		t.Fatalf("missing answer %q in brief:\n%s", v1Reply, run2.Brief)
	}
	answerID, err := strconv.ParseInt(match[1], 10, 64)
	if err != nil {
		t.Fatal(err)
	}

	yes := true
	v2Question := "第二轮的疑问：归档保留期设为多少天？"
	v2Supplement := "对上一版的补充：已采纳单独建表，落在数据变更与迁移任务。"
	v2Approach := "第二轮重写后的正文：新增 plan_clips 表，并补充幂等写入说明。"
	if err := c.store.FinishRun(sp, run2.RunID, store.RunResult{
		Outcome: "succeeded",
		Plan: &model.TechPlan{
			Journey:  &model.Journey{Text: "打开方案详情 → 查看两轮内容与补充说明"},
			Summary:  "第二轮重写后的方案摘要",
			Approach: v2Approach,
			Tasks: []model.PlanTask{{
				Title:    "新增 plan_clips 表迁移",
				Brief:    "建表与唯一索引",
				Size:     "small",
				Criteria: []string{"当迁移执行两次时，应保持幂等"},
				Checks:   []model.PlanCheck{{Criterion: 1, Run: "go test ./internal/api -run TestPlanDetailRoundsIncludesAllVersions"}},
			}},
			Questions: []model.PlanQuestion{{
				Question: v2Question,
				Options: []model.PlanOption{
					{Label: "30 天", Recommended: true},
					{Label: "90 天"},
				},
			}},
			AnswerOutcomes: []model.PlanAnswerOutcome{{
				AnswerID:          answerID,
				AnsweredQuestions: []string{"v1:q1"},
				Adopted:           &yes,
				Applied:           v2Supplement,
			}},
		},
	}); err != nil {
		t.Fatal(err)
	}

	req, _ := http.NewRequest("GET", c.base+"/api/v1/tasks/"+task.ID, nil)
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/v1/tasks/%s = %d", task.ID, res.StatusCode)
	}

	var detail struct {
		ID    string `json:"id"`
		State string `json:"state"`
		Plan  *struct {
			Version int `json:"version"`
			Plan    struct {
				Approach  string `json:"approach"`
				Questions []struct {
					Question string `json:"question"`
				} `json:"questions"`
				AnswerOutcomes []struct {
					AnswerID int64  `json:"answer_id"`
					Applied  string `json:"applied"`
				} `json:"answer_outcomes"`
			} `json:"plan"`
			Answers []struct {
				ID      int64  `json:"id"`
				Version int    `json:"version"`
				Text    string `json:"text"`
			} `json:"answers"`
			History []struct {
				Version int `json:"version"`
				Plan    struct {
					Approach  string `json:"approach"`
					Questions []struct {
						Question string `json:"question"`
					} `json:"questions"`
				} `json:"plan"`
			} `json:"history"`
		} `json:"plan"`
	}
	if err := json.NewDecoder(res.Body).Decode(&detail); err != nil {
		t.Fatal(err)
	}
	if detail.Plan == nil {
		t.Fatalf("missing plan in task detail")
	}

	totalRounds := len(detail.Plan.History) + 1
	if totalRounds < 2 {
		t.Fatalf("got %d rounds, want >= 2 (history=%d, version=%d)", totalRounds, len(detail.Plan.History), detail.Plan.Version)
	}
	if detail.Plan.Version != 2 {
		t.Errorf("latest plan version = %d, want 2", detail.Plan.Version)
	}
	if detail.Plan.History[0].Version != 1 {
		t.Errorf("history[0].version = %d, want 1", detail.Plan.History[0].Version)
	}
	if detail.Plan.History[0].Plan.Approach != v1Approach {
		t.Errorf("round 1 approach = %q, want %q", detail.Plan.History[0].Plan.Approach, v1Approach)
	}
	if len(detail.Plan.History[0].Plan.Questions) != 1 || detail.Plan.History[0].Plan.Questions[0].Question != v1Question {
		t.Errorf("round 1 questions = %+v, want %q", detail.Plan.History[0].Plan.Questions, v1Question)
	}
	if detail.Plan.Plan.Approach != v2Approach {
		t.Errorf("round 2 approach = %q, want %q", detail.Plan.Plan.Approach, v2Approach)
	}
	if len(detail.Plan.Plan.Questions) != 1 || detail.Plan.Plan.Questions[0].Question != v2Question {
		t.Errorf("round 2 questions = %+v, want %q", detail.Plan.Plan.Questions, v2Question)
	}
	if len(detail.Plan.Plan.AnswerOutcomes) != 1 || detail.Plan.Plan.AnswerOutcomes[0].Applied != v2Supplement {
		t.Errorf("round 2 answer_outcomes = %+v, want applied=%q", detail.Plan.Plan.AnswerOutcomes, v2Supplement)
	}
	if len(detail.Plan.Answers) != 1 || detail.Plan.Answers[0].Text != v1Reply {
		t.Errorf("answers = %+v, want %q", detail.Plan.Answers, v1Reply)
	}
}
