package pm

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// A verified task is reported to PM to sign; PM looks at the evidence and signs, the task goes to the merge
// queue, and he gets no merge card.
func TestPMSignsMergeInReportTurn(t *testing.T) {
	st, sp := opsSetup(t)
	task, err := st.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}})
	if err != nil {
		t.Fatal(err)
	}
	dev, _ := st.NextRun(sp)
	st.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234"})
	ver, _ := st.NextRun(sp)
	st.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}}})
	reps, _ := st.PendingReports()
	var rep *store.Report
	for i := range reps {
		if strings.HasPrefix(reps[i].Key, "merge_review:") {
			rep = &reps[i]
		}
	}
	if rep == nil {
		t.Fatalf("no merge review: %+v", reps)
	}
	a := New(st, gateModel{call: func(req provider.Request) provider.Response {
		last := req.Messages[len(req.Messages)-1]
		if strings.Contains(last.Content, "view_evidence") && !strings.Contains(last.Content, "merged") {
			args, _ := json.Marshal(map[string]any{"id": task.ID, "verdict": "merge", "summary": "保存按钮在，和要求一致"})
			return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{ID: "s", Type: "function",
				Function: provider.FunctionCall{Name: "sign_merge", Arguments: string(args)}}}}}
		}
		return provider.Response{Message: provider.Message{Content: "SKIP"}}
	}})
	a.Log = log.New(io.Discard, "", 0)
	if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
		t.Fatal(err)
	}
	got, _ := st.Task(task.ID)
	if got.State != "integrating" || st.InMergeReview(task.ID) {
		t.Fatalf("not signed: %s held=%v", got.State, st.InMergeReview(task.ID))
	}
	msgs, _ := st.Messages("pm:demo")
	for _, m := range msgs {
		if h, _ := m.Body["headline"].(string); strings.Contains(h, "等你合并") {
			t.Fatal("he got a merge card for a task PM signed")
		}
	}
}
