package store_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

func TestPlanQuestions(t *testing.T) {
	const questions = `[{"question":"同步时机？","options":[{"label":"立即","recommended":true},{"label":"延后","recommended":false}]}]`
	for _, tc := range []struct {
		name, field, want string
		invalid           bool
	}{
		{name: "Structured", field: `,"questions":` + questions, want: questions},
		{name: "EmptyMissing", want: `[]`},
		{name: "EmptyArray", field: `,"questions":[]`, want: `[]`},
		{name: "InvalidObject", field: `,"questions":{}`, want: `[]`, invalid: true},
		{name: "InvalidNull", field: `,"questions":null`, want: `[]`, invalid: true},
		{name: "InvalidOptions", field: `,"questions":[{"question":"同步时机？","options":[]}]`, want: `[]`, invalid: true},
		{name: "InvalidRecommended", field: `,"questions":[{"question":"同步时机？","options":[{"label":"立即","recommended":"yes"}]}]`, want: `[]`, invalid: true},
		{name: "InvalidMixedList", field: `,"questions":[` + questions[1:len(questions)-1] + `,{}]`, want: `[]`, invalid: true},
		{name: "OmittedRecommendation", field: `,"questions":[{"question":"同步时机？","options":[{"label":"立即","recommended":true},{"label":"延后"}]}]`, want: questions},
	} {
		t.Run(tc.name, func(t *testing.T) {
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
			task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "同步", Brief: "确定同步方案"})
			if err != nil {
				t.Fatal(err)
			}
			run, err := s.NextRun(sp)
			if err != nil || run == nil || run.Kind != "plan" {
				t.Fatalf("plan run: %+v, %v", run, err)
			}
			var result store.RunResult
			raw := `{"outcome":"succeeded","plan":{"summary":"同步方案摘要","approach":"按批次同步","tasks":[{"title":"实现同步","criteria":["同步成功"],"checks":[{"criterion":1,"manual":"观察同步结果"}]}]` + tc.field + `}}`
			if err := json.Unmarshal([]byte(raw), &result); err != nil {
				t.Fatal(err)
			}
			if err := s.FinishRun(sp, run.RunID, result); err != nil {
				t.Fatal(err)
			}
			got, err := s.Task(task.ID)
			if err != nil || got.State != "awaiting_approval" || got.Plan == nil || got.Plan.Plan.Approach != "按批次同步" {
				t.Fatalf("delivered plan: %+v, %v", got, err)
			}
			if raw, err := json.Marshal(got.Plan.Plan.Questions); err != nil || string(raw) != tc.want {
				t.Fatalf("stored plan questions = %s, %v, want %s", raw, err, tc.want)
			}
			for _, conv := range []string{"group:demo", "pm:demo"} {
				msgs, _, err := s.MessagesPage(conv, 10, "")
				if err != nil {
					t.Fatal(err)
				}
				found := 0
				for _, msg := range msgs {
					if msg.Kind != "result" || msg.Body["taskId"] != task.ID {
						continue
					}
					raw, err := json.Marshal(msg)
					if err != nil {
						t.Fatal(err)
					}
					var card struct {
						Detail    string          `json:"detail"`
						Questions json.RawMessage `json:"questions"`
					}
					if err := json.Unmarshal(raw, &card); err != nil {
						t.Fatal(err)
					}
					// Message bodies round-trip through a map, so compare with canonical map JSON.
					var want []map[string]any
					if err := json.Unmarshal([]byte(tc.want), &want); err != nil {
						t.Fatal(err)
					}
					wantJSON, err := json.Marshal(want)
					if err != nil || card.Detail != "同步方案摘要" || string(card.Questions) != string(wantJSON) {
						t.Fatalf("%s card = %s, want questions %s", conv, raw, wantJSON)
					}
					found++
				}
				if found != 1 {
					t.Fatalf("%s got %d plan cards", conv, found)
				}
			}
			lines, err := s.RunLog(run.RunID, 20)
			if err != nil {
				t.Fatal(err)
			}
			if count := strings.Count(strings.Join(lines, "\n"), "忽略不合法的方案 questions"); (tc.invalid && count != 1) || (!tc.invalid && count != 0) {
				t.Fatalf("unexpected log: %q", lines)
			}
			if tc.name == "Structured" {
				if _, err := s.RevisePlan(task.ID, "按立即同步来写"); err != nil {
					t.Fatal(err)
				}
				rewrite, err := s.NextRun(sp)
				if err != nil || rewrite == nil || !strings.Contains(rewrite.Brief, "按立即同步来写") || !strings.Contains(rewrite.Brief, questions) {
					t.Fatalf("rewrite run: %+v, %v", rewrite, err)
				}
			}
		})
	}
}
