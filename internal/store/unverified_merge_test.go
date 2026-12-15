package store_test

import (
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func TestUnverifiedMergeCardData(t *testing.T) {
	const (
		group = "group:demo"
		sha   = "8f3a1c2e44d1234"
		actor = "reviewer"
	)
	for _, action := range []string{"merge", "back"} {
		t.Run(action, func(t *testing.T) {
			s, clock, sp, _ := spaceSetup(t)
			if err := s.AssignSpace("demo", sp); err != nil {
				t.Fatal(err)
			}
			criteria := []model.Criterion{
				{Text: " 请求首页时应返回成功 "},
				{Text: "打开首页时应显示问候语"},
				{Text: "手机端应完整显示问候语"},
			}
			task, err := s.CreateTask("demo", store.NewTask{Title: "Greeting", Bot: "demo-dev-1", Criteria: criteria})
			if err != nil {
				t.Fatal(err)
			}
			ver := devToVerify(t, s, sp, task.ID)
			if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
				{ID: "http", Status: "pass", Criteria: []string{"C1"}},
				{ID: "ai-C2", Status: "unverified", Criteria: []string{"C2"}, AI: true},
			}}); err != nil {
				t.Fatal(err)
			}
			readCard := func() (model.Message, map[string]any, int) {
				t.Helper()
				msgs, _, err := s.MessagesPage(group, 100, "")
				if err != nil {
					t.Fatal(err)
				}
				var card model.Message
				var data map[string]any
				for _, msg := range msgs {
					if payload, ok := msg.Body["unverifiedMerge"].(map[string]any); ok {
						if card.ID != "" {
							t.Fatalf("duplicate merge card: %s and %s", card.ID, msg.ID)
						}
						card, data = msg, payload
					}
				}
				if card.ID == "" {
					t.Fatal("missing unverified merge card")
				}
				return card, data, len(msgs)
			}
			card, data, count := readCard()
			report, ok := card.Body["acceptanceResult"].(map[string]any)
			if !ok || report["runId"] != ver.RunID || card.Body["taskTitle"] != task.Title {
				t.Fatalf("missing verification snapshot or task title: %+v", card.Body)
			}
			if items, ok := report["items"].([]any); !ok || len(items) != 3 {
				t.Fatalf("incomplete verification report: %+v", report)
			}
			if data["state"] != "pending" || data["totalChecks"] != float64(3) ||
				data["passedChecks"] != float64(1) || data["branch"] != ver.Repo.Branch || ver.Repo.Branch == "" {
				t.Fatalf("pending card = %+v, verify branch = %q", data, ver.Repo.Branch)
			}
			items, ok := data["unverifiedCriteria"].([]any)
			if !ok || len(items) != 2 {
				t.Fatalf("unverified criteria = %+v", data["unverifiedCriteria"])
			}
			for i, id := range []string{"C2", "C3"} {
				item, ok := items[i].(map[string]any)
				if !ok || item["id"] != id || item["description"] != criteria[i+1].Text {
					t.Fatalf("criterion %s = %+v", id, items[i])
				}
			}
			checkInPlace := func() map[string]any {
				t.Helper()
				updated, data, newCount := readCard()
				actions, ok := updated.Body["actions"].([]any)
				if updated.ID != card.ID || updated.At != card.At || newCount != count || !ok || len(actions) != 0 {
					t.Fatalf("expected card %s updated in place with no actions, got %+v (%d → %d messages)", card.ID, updated, count, newCount)
				}
				return data
			}
			clock.add(time.Minute)
			actedAt := float64(clock.now().UnixMilli())
			if _, err := s.TaskActionByUser(task.ID, action, "", actor); err != nil {
				t.Fatal(err)
			}
			data = checkInPlace()
			if action == "back" {
				if data["state"] != "returned" || data["returnedBy"] != actor || data["returnedAt"] != actedAt {
					t.Fatalf("returned card = %+v", data)
				}
				return
			}
			if data["state"] != "confirmed" || data["mergeSha"] != nil {
				t.Fatalf("confirmed card before integration = %+v", data)
			}
			in, err := s.NextRun(sp)
			if err != nil || in == nil || in.Kind != "integrate" {
				t.Fatalf("integrate run = %+v, %v", in, err)
			}
			checkInPlace()
			clock.add(time.Minute)
			if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: sha}); err != nil {
				t.Fatal(err)
			}
			data = checkInPlace()
			if data["state"] != "merged" || data["mergeSha"] != sha || data["targetBranch"] != in.Repo.Target ||
				data["confirmedBy"] != actor || data["confirmedAt"] != actedAt {
				t.Fatalf("merged card = %+v", data)
			}
		})
	}
}
