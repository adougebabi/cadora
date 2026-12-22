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

type triageModel struct {
	provider.Mock
	call func(n int, req provider.Request) provider.Response
	n    int
}

func (p *triageModel) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	p.n++
	return p.call(p.n, req), nil
}

// A criterion fails twice in a row: PM gets the triage instead of him, retries with instructions, and he
// gets no card.
func TestPMTriagesRepeatedFailure(t *testing.T) {
	st, sp := opsSetup(t)
	task, err := st.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}})
	if err != nil {
		t.Fatal(err)
	}
	failing := []flow.CheckResult{{ID: "ai-C1", Status: "fail", Summary: "找不到保存按钮", Criteria: []string{"C1"}, AI: true}}
	for round := 1; round <= 2; round++ {
		dev, _ := st.NextRun(sp)
		if dev == nil || dev.Kind != "dev" {
			t.Fatalf("round %d dev: %+v", round, dev)
		}
		st.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234"})
		ver, _ := st.NextRun(sp)
		if ver == nil || ver.Kind != "verify" {
			t.Fatalf("round %d verify: %+v", round, ver)
		}
		st.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: failing})
	}
	reps, _ := st.PendingReports()
	var rep *store.Report
	for i := range reps {
		if strings.HasPrefix(reps[i].Key, "triage:") {
			rep = &reps[i]
		}
		if reps[i].Key == "parked" && reps[i].TaskID == task.ID {
			t.Fatal("reported as stopped while PM triages it")
		}
	}
	if rep == nil {
		t.Fatalf("no triage report: %+v", reps)
	}
	p := &triageModel{call: func(n int, req provider.Request) provider.Response {
		if n == 1 {
			last := req.Messages[len(req.Messages)-1].Content
			// The recent runs come with the note: PM does not spend steps fetching them (8e).
			if !strings.Contains(last, "update_task_criteria") || !strings.Contains(last, "找不到保存按钮") || !strings.Contains(last, "最近的运行") {
				t.Errorf("triage note = %q", last)
			}
			args, _ := json.Marshal(map[string]any{"id": task.ID, "action": "retry", "note": "保存按钮要放在表单底部的操作栏里，不是顶栏"})
			return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{ID: "r", Type: "function",
				Function: provider.FunctionCall{Name: "task_action", Arguments: string(args)}}}}}
		}
		return provider.Response{Message: provider.Message{Content: "SKIP"}}
	}}
	a := New(st, p)
	a.Log = log.New(io.Discard, "", 0)
	if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
		t.Fatal(err)
	}
	got, _ := st.Task(task.ID)
	if got.State == "parked" || st.InTriage(task.ID) {
		t.Fatalf("still stuck after PM retried: %s triage=%v", got.State, st.InTriage(task.ID))
	}
	if ds, _ := st.Decisions("open"); len(ds) != 0 {
		t.Fatalf("he was asked: %+v", ds)
	}
	// PM's retry goes back to development with its note, not to another verification of the same code.
	if next, _ := st.NextRun(sp); next == nil || next.Kind != "dev" || !strings.Contains(next.Brief, "表单底部") {
		t.Fatalf("retry did not go to the dev bot with PM's note: %+v", next)
	}
}
