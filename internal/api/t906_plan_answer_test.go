package api_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/model"
)

const seededPlan = "/api/v1/tasks/T-91061"

func planDetail(t *testing.T, c *client) model.Task {
	t.Helper()
	code, body, _ := c.do("GET", seededPlan+"?project=cadora", "")
	if code != 200 {
		t.Fatalf("detail: %d %v", code, body)
	}
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	var task model.Task
	if err := json.Unmarshal(raw, &task); err != nil {
		t.Fatal(err)
	}
	if task.Plan == nil {
		t.Fatal("detail has no plan")
	}
	return task
}

// C5: the seeded plan's detail has every round's text and what each says about the version before.
func TestSeededPlanDetailHasEveryRound(t *testing.T) {
	c := setup(t)
	c.login()
	task := planDetail(t, c)
	rounds := append(task.Plan.History, *task.Plan)
	if len(rounds) < 2 {
		t.Fatalf("got %d rounds, want at least 2", len(rounds))
	}
	answers := map[int64]model.PlanAnswer{}
	for _, a := range task.Plan.Answers {
		answers[a.ID] = a
	}
	for i, v := range rounds {
		if v.Version != i+1 || v.Created <= 0 || strings.TrimSpace(v.Plan.Approach) == "" {
			t.Fatalf("round %d is not displayable: %+v", i+1, v)
		}
		if i == 0 {
			continue
		}
		if v.Plan.Approach == rounds[i-1].Plan.Approach || v.Created <= rounds[i-1].Created {
			t.Errorf("round %d does not follow on round %d", i+1, i)
		}
		supplemented := false
		for _, o := range v.Plan.AnswerOutcomes {
			a, ok := answers[o.AnswerID]
			if !ok || a.QuestionText == "" || o.Applied == "" {
				t.Errorf("round %d: note %+v has no answer to show", i+1, o)
			}
			supplemented = supplemented || a.Version == i
		}
		if !supplemented {
			t.Errorf("round %d says nothing about v%d", i+1, i)
		}
	}
}

// C2, C3: blank and malformed bodies get a 400 with a reason; nothing is stored or queued.
func TestPlanAnswerBadBodies(t *testing.T) {
	c := setup(t)
	c.login()
	before := planDetail(t, c)
	for _, tc := range []struct{ name, method, path, body, code string }{
		{"no body", "POST", "/feedback", ``, "EMPTY_ANSWER"},
		{"empty object", "POST", "/feedback", `{}`, "EMPTY_ANSWER"},
		{"blank answer", "POST", "/feedback", `{"planVersion":3,"text":" ","answers":[{"question":1,"text":"  "}]}`, "EMPTY_ANSWER"},
		{"nothing to save", "PUT", "/plan-answers", `{"planVersion":3}`, "EMPTY_ANSWER"},
		{"not JSON", "POST", "/feedback", `不限制`, "INVALID_JSON"},
		{"null", "POST", "/feedback", `null`, "INVALID_JSON"},
		{"list", "PUT", "/plan-answers", `[{"question":1,"text":"不限制"}]`, "INVALID_JSON"},
		{"cut off", "POST", "/feedback", `{"planVersion":3,"answers":[{"question":1,"text":"不限`, "INVALID_JSON"},
		{"trailing content", "POST", "/feedback", `{"planVersion":3,"answers":[{"question":1,"text":"不限制"}]}{"x":1}`, "INVALID_JSON"},
		{"wrong type", "PUT", "/plan-answers", `{"planVersion":3,"answers":[{"question":"1","text":"不限制"}]}`, "INVALID_JSON"},
		{"answers not a list", "POST", "/feedback", `{"planVersion":3,"answers":"不限制"}`, "INVALID_JSON"},
		{"no version", "POST", "/feedback", `{"answers":[{"question":1,"text":"不限制"}]}`, "INVALID"},
		{"negative version", "PUT", "/plan-answers", `{"planVersion":-1,"answers":[{"question":1,"text":"不限制"}]}`, "INVALID"},
		{"null answer after a valid one", "POST", "/feedback", `{"planVersion":3,"answers":[{"question":1,"text":"不限制"},null]}`, "INVALID"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, body, _ := c.do(tc.method, seededPlan+tc.path+"?project=cadora", tc.body)
			e, _ := body["error"].(map[string]any)
			if message, _ := e["message"].(string); status != 400 || e["code"] != tc.code || message == "" {
				t.Fatalf("got %d %v, want 400 %s with a message", status, body, tc.code)
			}
			after := planDetail(t, c)
			if after.State != before.State || after.Plan.Version != before.Plan.Version || len(after.Plan.Answers) != len(before.Plan.Answers) {
				t.Fatalf("a refused answer left a trace: %s %+v", after.State, after.Plan.Answers)
			}
		})
	}
}
