package model

import (
	"encoding/json"
	"fmt"
	"strings"
)

// UnmarshalJSON isolates questions so an invalid list cannot discard the rest of the plan.
func (p *TechPlan) UnmarshalJSON(data []byte) error {
	type plan TechPlan
	var next TechPlan
	wire := struct {
		*plan
		Questions json.RawMessage `json:"questions"`
	}{plan: (*plan)(&next)}
	if err := json.Unmarshal(data, &wire); err != nil {
		return err
	}
	next.Questions = []PlanQuestion{}
	if len(wire.Questions) > 0 {
		questions, err := decodePlanQuestions(wire.Questions)
		if err != nil {
			next.QuestionsError = err
		} else {
			next.Questions = questions
		}
	}
	*p = next
	return nil
}

func decodePlanQuestions(raw json.RawMessage) ([]PlanQuestion, error) {
	var wire []struct {
		Question string `json:"question"`
		Options  []struct {
			Label       string          `json:"label"`
			Detail      string          `json:"detail"`
			Recommended json.RawMessage `json:"recommended"`
		} `json:"options"`
		Reopens      []string `json:"reopens"`
		ReopenReason string   `json:"reopen_reason"`
	}
	if err := json.Unmarshal(raw, &wire); err != nil {
		return nil, err
	}
	if wire == nil {
		return nil, fmt.Errorf("questions 必须是数组")
	}
	questions := make([]PlanQuestion, 0, len(wire))
	for i, q := range wire {
		if strings.TrimSpace(q.Question) == "" || len(q.Options) == 0 {
			return nil, fmt.Errorf("第 %d 个问题缺少问题文本或候选项", i+1)
		}
		question := PlanQuestion{Question: q.Question, Options: make([]PlanOption, 0, len(q.Options)), Reopens: q.Reopens, ReopenReason: strings.TrimSpace(q.ReopenReason)}
		for j, o := range q.Options {
			if strings.TrimSpace(o.Label) == "" {
				return nil, fmt.Errorf("第 %d 个问题的第 %d 个候选项缺少名称", i+1, j+1)
			}
			// Older plans omitted recommended for options that were not recommended.
			recommended := string(o.Recommended)
			if recommended != "" && recommended != "false" && recommended != "true" {
				return nil, fmt.Errorf("第 %d 个问题的第 %d 个候选项的 recommended 必须是布尔值", i+1, j+1)
			}
			question.Options = append(question.Options, PlanOption{Label: o.Label, Detail: o.Detail, Recommended: recommended == "true"})
		}
		questions = append(questions, question)
	}
	return questions, nil
}
