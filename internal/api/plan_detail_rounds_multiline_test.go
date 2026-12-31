package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-924 C1
func TestPlanDetailRoundsMultilineWhitespacePreserved(t *testing.T) {
	c := setup(t)
	c.login()
	invite, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	const project = "cadora"
	engine := "claude"
	spaceID, token, err := c.store.JoinSpace(invite, "plan-detail-rounds", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{engine}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.SaveSettings(project, json.RawMessage(fmt.Sprintf(`{"devSpaces":[%q]}`, spaceID))); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.UpdateBot("cad-plan", store.BotPatch{Engine: &engine, EngineSpace: &spaceID}); err != nil {
		t.Fatal(err)
	}
	planTask, err := c.store.CreatePlanTask(project, store.NewPlan{Title: "文本往返", Brief: "多行文本保真验证"})
	if err != nil {
		t.Fatal(err)
	}
	taskPath := "/api/v1/tasks/" + planTask.ID
	scope := "?project=" + project

	marshal := func(v any) []byte {
		t.Helper()
		raw, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	submit := func(plan model.TechPlan) {
		t.Helper()
		run, err := c.store.NextRun(spaceID)
		if err != nil || run == nil || run.TaskID != planTask.ID || run.Kind != "plan" {
			t.Fatalf("next plan run = %+v, %v", run, err)
		}
		draft := marshal(plan)
		body := marshal(store.RunResult{Outcome: "succeeded", PlanDraft: &draft})
		req, err := http.NewRequest(http.MethodPost, c.base+"/space/v1/runs/"+run.RunID+"/result", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		res, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			raw, _ := io.ReadAll(res.Body)
			t.Fatalf("submit plan draft: %d %s", res.StatusCode, raw)
		}
	}
	read := func(version int, state string) model.Task {
		t.Helper()
		res, err := c.http.Get(c.base + taskPath + scope)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("detail status = %d", res.StatusCode)
		}
		var detail model.Task
		if err := json.NewDecoder(res.Body).Decode(&detail); err != nil {
			t.Fatal(err)
		}
		if detail.Plan == nil || detail.Plan.Version != version || detail.State != state {
			t.Fatalf("want v%d in %s, got plan %+v in %s (report: %q)", version, state, detail.Plan, detail.State, detail.LastReport)
		}
		return detail
	}
	revise := func(version int, answers ...store.PlanCardAnswer) {
		t.Helper()
		body := marshal(struct {
			Version int                    `json:"planVersion"`
			Answers []store.PlanCardAnswer `json:"answers"`
		}{version, answers})
		if status, reply, _ := c.do(http.MethodPost, taskPath+"/feedback"+scope, string(body)); status != http.StatusOK {
			t.Fatalf("revise v%d: %d %v", version, status, reply)
		}
	}
	answerID := func(detail model.Task, question int) int64 {
		t.Helper()
		for _, answer := range detail.Plan.Answers {
			if answer.Version == detail.Plan.Version && answer.Question == question {
				return answer.ID
			}
		}
		t.Fatalf("missing saved answer to v%d:q%d", detail.Plan.Version, question)
		return 0
	}
	assertText := func(version int, field, got, want string) {
		t.Helper()
		if got != want {
			i := 0
			for i < min(len(got), len(want)) && got[i] == want[i] {
				i++
			}
			t.Errorf("v%d %s differs at byte %d: got %d bytes, want %d", version, field, i, len(got), len(want))
		}
	}

	approach := "  首行保留前导空格  \n第二行包含内容\n  第三行保留尾随空格  \n" + strings.Repeat("长文本段落：保持每个字符原样返回。", 70)
	base := model.TechPlan{
		Summary: "逐字节回归", Approach: approach,
		Tasks: []model.PlanTask{{Title: "文本校验", Brief: "校验正文", Size: "small", Criteria: []string{"文本原样返回"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对文本原样返回"}}}},
	}
	question := func(text string) model.PlanQuestion {
		return model.PlanQuestion{Question: text, Options: []model.PlanOption{{Label: "确认"}}}
	}
	first := base
	first.Questions = []model.PlanQuestion{question("确认文本？"), question("删掉原文？")}
	submit(first)
	revise(1, store.PlanCardAnswer{Question: 1, Text: "确认"}, store.PlanCardAnswer{Question: 2, Text: "删掉"})
	detail := read(1, "ready")
	appliedID, declinedID := answerID(detail, 1), answerID(detail, 2)

	const appliedNote = "  补充说明首行前有空格\n补充说明第二行后有空格  \n\n  补充说明第四行前有空格  \n"
	reasonNote := "  未采纳说明首行  \r\n\r\n" + strings.Repeat("\t长补充说明保留 CRLF 和行尾空格  \r\n", 120)
	adopted, declined := true, false
	second := base
	second.Questions = []model.PlanQuestion{question("是否更新第一条答复？")}
	second.AnswerOutcomes = []model.PlanAnswerOutcome{
		{AnswerID: appliedID, AnsweredQuestions: []string{"v1:q1"}, Adopted: &adopted, Applied: appliedNote},
		{AnswerID: declinedID, AnsweredQuestions: []string{"v1:q2"}, Adopted: &declined, Reason: reasonNote},
	}
	assertSecond := func(round model.PlanVersion) {
		t.Helper()
		if round.Version != 2 || len(round.Plan.AnswerOutcomes) != 2 || len(round.Plan.ResolvedQuestions) != 2 {
			t.Fatalf("expected v2 with both answer outcomes and resolved questions, got %+v", round)
		}
		assertText(2, "approach", round.Plan.Approach, approach)
		assertText(2, "applied", round.Plan.AnswerOutcomes[0].Applied, appliedNote)
		assertText(2, "reason", round.Plan.AnswerOutcomes[1].Reason, reasonNote)
		assertText(2, "resolved question applied", round.Plan.ResolvedQuestions[0].Applied, appliedNote)
		assertText(2, "resolved question reason", round.Plan.ResolvedQuestions[1].Reason, reasonNote)
	}
	submit(second)
	detail = read(2, "awaiting_approval")
	if len(detail.Plan.History) != 1 || detail.Plan.History[0].Version != 1 {
		t.Fatalf("expected v1 in history, got %+v", detail.Plan.History)
	}
	assertText(1, "historical approach", detail.Plan.History[0].Plan.Approach, approach)
	assertSecond(*detail.Plan)

	revise(2, store.PlanCardAnswer{Question: 1, Text: "更新第一条答复"})
	replacementID := answerID(read(2, "ready"), 1)
	const blankNote = " \t\r\n  "
	third := base
	third.AnswerOutcomes = append([]model.PlanAnswerOutcome(nil), second.AnswerOutcomes...)
	third.AnswerOutcomes[0].Applied = blankNote
	// The new answer supersedes v1:q1, so its old answer may have a blank explanation.
	third.AnswerOutcomes = append(third.AnswerOutcomes, model.PlanAnswerOutcome{
		AnswerID: replacementID, AnsweredQuestions: []string{"v2:q1", "v1:q1"}, Adopted: &adopted, Applied: blankNote,
	})
	submit(third)
	detail = read(2, "ready")
	if want := fmt.Sprintf("回答 %d 已采纳，但没有在 applied 里说明", replacementID); !strings.Contains(detail.LastReport, want) {
		t.Fatalf("expected blank applied to reject the active answer: got %q, want %q", detail.LastReport, want)
	}

	third.AnswerOutcomes[2].Applied = "更新后的说明"
	third.AnswerOutcomes[1].Reason = blankNote
	submit(third)
	detail = read(2, "ready")
	if want := fmt.Sprintf("回答 %d 缺少未采纳的原因", declinedID); !strings.Contains(detail.LastReport, want) {
		t.Fatalf("expected blank reason to reject the declined answer: got %q, want %q", detail.LastReport, want)
	}

	third.AnswerOutcomes[1].Reason = reasonNote
	submit(third)
	detail = read(3, "awaiting_approval")
	if len(detail.Plan.History) != 2 || len(detail.Plan.Plan.AnswerOutcomes) != 3 {
		t.Fatalf("expected two historical rounds and three current answer outcomes, got %+v", detail.Plan)
	}
	assertSecond(detail.Plan.History[1])
	assertText(3, "superseded applied", detail.Plan.Plan.AnswerOutcomes[0].Applied, blankNote)
}
