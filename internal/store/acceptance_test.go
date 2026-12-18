package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// lastResultCard is the newest result card in the project group, with its structured copy decoded.
func lastResultCard(t *testing.T, s *store.Store) (model.Message, *model.AcceptanceResult) {
	t.Helper()
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Kind != "result" {
			continue
		}
		raw, ok := msgs[i].Body["acceptanceResult"]
		if !ok {
			return msgs[i], nil
		}
		b, _ := json.Marshal(raw)
		var a model.AcceptanceResult
		if err := json.Unmarshal(b, &a); err != nil {
			t.Fatal(err)
		}
		return msgs[i], &a
	}
	t.Fatal("no result card")
	return model.Message{}, nil
}

func lastGroupText(t *testing.T, s *store.Store, contains string) string {
	t.Helper()
	msgs, _ := s.Messages("group:demo")
	for i := len(msgs) - 1; i >= 0; i-- {
		if text, _ := msgs[i].Body["text"].(string); strings.Contains(text, contains) {
			return text
		}
	}
	t.Fatalf("no group line containing %q", contains)
	return ""
}

func TestAcceptanceDecisionUsesCurrentVerification(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"autoMerge":false}`)); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	var shots []model.Screenshot
	for _, side := range []string{"before", "after"} {
		id, err := s.AddArtifact(sp, ver.RunID, "visual-"+side+".png", []byte("image"))
		if err != nil {
			t.Fatal(err)
		}
		shots = append(shots, model.Screenshot{Name: "首页", Viewport: 390, Comparison: side, ArtifactID: id})
	}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Screenshots: shots,
		Checks: []flow.CheckResult{{ID: "greet", Status: "pass", Criteria: []string{"C1"}}}}); err != nil {
		t.Fatal(err)
	}
	msg, acc := lastResultCard(t, s)
	actions, _ := msg.Body["actions"].([]any)
	if acc == nil || acc.RunID != ver.RunID || msg.Body["taskTitle"] != task.Title || len(actions) != 1 || actions[0].(map[string]any)["id"] != "merge" {
		t.Fatalf("acceptance decision = %+v", msg.Body)
	}
	evidence, _ := msg.Body["evidence"].([]any)
	if len(evidence) != 3 || evidence[0].(map[string]any)["comparison"] != "before" || evidence[1].(map[string]any)["comparison"] != "after" {
		t.Fatalf("comparison evidence = %+v", evidence)
	}
	if _, err := s.TaskActionByUser(task.ID, "merge", "", "user", "stale-run"); err == nil {
		t.Fatal("stale acceptance decision was allowed to merge")
	}
	got, err := s.TaskActionByUser(task.ID, "merge", "", "user", ver.RunID)
	if err != nil || got.State != "integrating" {
		t.Fatalf("current acceptance decision did not queue a merge: %+v, %v", got, err)
	}
	if _, err := s.TaskActionByUser(task.ID, "merge", "", "user", ver.RunID); err == nil {
		t.Fatal("duplicate acceptance decision was allowed to merge")
	}
}

// C4: while the verification runs, the task reports which check it is on and how long it has run.
// C1 + C2: a failed verification lists every check (number, description, passed, reason only when it
// failed), which rework round it is and which dev bot it went back to; the group line says the same.
func TestAcceptanceFailedIsStructured(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}, {Text: "当接口返回时，应带 ok"}}})
	ver := devToVerify(t, s, sp, task.ID)

	running, err := s.AcceptanceResult(task.ID)
	if err != nil || running.State != "running" || running.RunID != ver.RunID {
		t.Fatalf("started: %v %+v", err, running)
	}
	c.add(42 * time.Second)
	if _, err := s.RunEvents(sp, ver.RunID, []store.RunEvent{{Kind: "progress", Current: 2, Total: 3}}); err != nil {
		t.Fatal(err)
	}
	running, _ = s.AcceptanceResult(task.ID)
	if running.Current != 2 || running.Total != 3 || running.ElapsedSec != 42 {
		t.Fatalf("progress: %+v", running)
	}
	if got, _ := s.Task(task.ID); got.AcceptanceResult == nil || got.AcceptanceResult.Current != 2 {
		t.Fatalf("task detail carries progress: %+v", got.AcceptanceResult)
	}

	c.add(18 * time.Second)
	checks := []flow.CheckResult{
		{ID: "greet", Status: "pass", Criteria: []string{"C1"}},
		{ID: "api", Status: "fail", Summary: "缺少 ok 字段", Output: "body: {}", Criteria: []string{"C2"}},
		{ID: "unit", Status: "error", Output: "line 1\npanic: boom"},
	}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.AcceptanceResult(task.ID)
	if a.State != "failed" || a.ElapsedSec != 60 || len(a.Items) != 3 || a.Total != 3 {
		t.Fatalf("result: %+v", a)
	}
	want := []model.AcceptanceItem{
		{No: 1, ID: "greet", Description: "C1：当打开首页时，应显示问候", Passed: true, Status: "pass", Reason: ""},
		{No: 2, ID: "api", Description: "C2：当接口返回时，应带 ok", Passed: false, Status: "fail", Reason: "缺少 ok 字段"},
		{No: 3, ID: "unit", Description: "检查 unit", Passed: false, Status: "error", Reason: "panic: boom"},
	}
	for i, w := range want {
		g := a.Items[i]
		if g.No != w.No || g.ID != w.ID || g.Description != w.Description || g.Passed != w.Passed || g.Status != w.Status || g.Reason != w.Reason {
			t.Fatalf("item %d = %+v, want %+v", i+1, g, w)
		}
	}
	if a.ReworkCount != 1 || a.BotID != "demo-dev-1" || a.BotName == "" || a.Escalated {
		t.Fatalf("rework: %+v", a)
	}
	if a.Summary == "" {
		t.Fatal("the old summary line stays as the fallback")
	}
	_, card := lastResultCard(t, s)
	if card == nil || card.ReworkCount != 1 || len(card.Items) != 3 || card.BotID != "demo-dev-1" {
		t.Fatalf("card copy: %+v", card)
	}
	line := lastGroupText(t, s, "还得改改")
	if !strings.Contains(line, "2/3 项未通过") || !strings.Contains(line, "第 1 次") || !strings.Contains(line, "@"+a.BotName) {
		t.Fatalf("hand-back line: %q", line)
	}
	// The JSON the API sends: a passed item has an empty reason, not a missing one.
	b, _ := json.Marshal(a.Items[0])
	if !strings.Contains(string(b), `"reason":""`) || !strings.Contains(string(b), `"passed":true`) {
		t.Fatalf("item json: %s", b)
	}
}

// C3: a verification that passes and merges by itself ends up with the merge commit on the target branch,
// on the task and on the result card.
func TestAcceptancePassedAutoMergeHasMergeSHA(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"autoMerge":true}`)); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}}})
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "greet", Status: "pass", Criteria: []string{"C1"}}}}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.AcceptanceResult(task.ID)
	if a.State != "passed" || a.MergeSHA != "" || a.ReworkCount != 0 || len(a.Items) != 1 || !a.Items[0].Passed {
		t.Fatalf("passed: %+v", a)
	}
	msg, card := lastResultCard(t, s)
	if card == nil || !card.AutoMerge || card.MergeSHA != "" {
		t.Fatalf("pending auto merge: %+v", card)
	}
	messages, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if text, _ := m.Body["text"].(string); strings.Contains(text, "直接合并") {
			t.Fatalf("duplicate merge bubble: %q", text)
		}
	}
	in, _ := s.NextRun(sp)
	if in == nil || in.Kind != "integrate" {
		t.Fatalf("integrate: %+v", in)
	}
	sha := "0123456789abcdef0123456789abcdef01234567"
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: sha}); err != nil {
		t.Fatal(err)
	}
	a, _ = s.AcceptanceResult(task.ID)
	if a.MergeSHA != sha || a.TargetBranch != "main" {
		t.Fatalf("merged: %+v", a)
	}
	if merged, card := lastResultCard(t, s); merged.ID != msg.ID || card == nil || !card.AutoMerge || card.MergeSHA != sha {
		t.Fatalf("card copy: %+v", card)
	}
}

// C5: a task verified before T-328 (or never) has no structured result: the API answers with the old
// summary and an empty state instead of failing, and the task detail simply has none.
func TestAcceptanceMissingFallsBackToSummary(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1"})
	a, err := s.AcceptanceResult(task.ID)
	if err != nil || a.State != "" || len(a.Items) != 0 {
		t.Fatalf("none yet: %v %+v", err, a)
	}
	if got, _ := s.Task(task.ID); got.AcceptanceResult != nil {
		t.Fatalf("task detail: %+v", got.AcceptanceResult)
	}
	if _, err := s.AcceptanceResult("T-404"); err == nil {
		t.Fatal("unknown task")
	}
	// A run that dies without reporting does not stay "running" forever.
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "failed", Summary: "准备验收失败：npm ci 报错"}); err != nil {
		t.Fatal(err)
	}
	a, _ = s.AcceptanceResult(task.ID)
	if a.State != "failed" || a.Summary == "" || len(a.Items) != 0 {
		t.Fatalf("setup failure: %+v", a)
	}
	// Setup failure must also replace the running progress row (no residual progress row).
	msgs, _ := s.Messages("group:demo")
	for _, m := range msgs {
		if m.Kind == "result" && m.Body["phase"] == "progress" {
			t.Fatalf("residual progress row after setup failure: %+v", m)
		}
	}
}

// T-330 C1/C2/C3: verification posts a single live progress row with space, check description, k/n and
// elapsed time, updates it in place while running, and replaces it in place with the result card on finish.
func TestAcceptanceProgressRowAndInPlaceReplacement(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{
		Title: "Filter",
		Bot:   "demo-dev-1",
		Criteria: []model.Criterion{
			{Text: "当点击标签时，应筛选任务"},
			{Text: "当切换项目时，应清空筛选"},
		},
	})
	ver := devToVerify(t, s, sp, task.ID)

	// C1: live progress row exists with taskId, spaceName, summary, startedAt; no "我开始验收" event bubble.
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range msgs {
		if m.Kind == "event" && strings.Contains(msgText(m), "开始验收") {
			t.Fatalf("unexpected verify start bubble: %+v", m)
		}
	}
	progressMsg, progressAcc := lastResultCard(t, s)
	if progressMsg.Body["phase"] != "progress" || progressMsg.Body["taskId"] != task.ID {
		t.Fatalf("expected progress message, got %+v", progressMsg)
	}
	if progressAcc == nil || progressAcc.State != "running" || progressAcc.SpaceName != "My VPS" || progressAcc.StartedAt == 0 || progressAcc.Summary == "" {
		t.Fatalf("initial progress acceptanceResult = %+v", progressAcc)
	}

	// C1 + C2: progress + activity events update current/total/summary and elapsedSec in place.
	c.add(18 * time.Second)
	if _, err := s.RunEvents(sp, ver.RunID, []store.RunEvent{
		{Kind: "progress", Current: 2, Total: 4, Text: "运行 C1–C4 自动化测试及截图比对"},
	}); err != nil {
		t.Fatal(err)
	}
	updatedMsg, updatedAcc := lastResultCard(t, s)
	if updatedMsg.ID != progressMsg.ID {
		t.Fatalf("progress message id changed: %s -> %s", progressMsg.ID, updatedMsg.ID)
	}
	if updatedAcc.Current != 2 || updatedAcc.Total != 4 || updatedAcc.Summary != "运行 C1–C4 自动化测试及截图比对" || updatedAcc.ElapsedSec != 18 {
		t.Fatalf("updated progress = %+v", updatedAcc)
	}
	if _, err := s.RunEvents(sp, ver.RunID, []store.RunEvent{
		{Kind: "activity", Text: "截图 group-375.png"},
	}); err != nil {
		t.Fatal(err)
	}
	_, updatedAcc = lastResultCard(t, s)
	if updatedAcc.Summary != "截图 group-375.png" || updatedAcc.Current != 2 || updatedAcc.Total != 4 {
		t.Fatalf("activity update = %+v", updatedAcc)
	}

	// C3: finishing replaces that exact message in place with the result card; zero progress rows remain.
	c.add(24 * time.Second)
	checks := []flow.CheckResult{
		{ID: "filter", Status: "pass", Criteria: []string{"C1"}},
		{ID: "reset", Status: "pass", Criteria: []string{"C2"}},
	}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks}); err != nil {
		t.Fatal(err)
	}
	finalMsg, finalAcc := lastResultCard(t, s)
	if finalMsg.ID != progressMsg.ID {
		t.Fatalf("expected in-place replacement of %s, got new message %s", progressMsg.ID, finalMsg.ID)
	}
	if finalMsg.Body["phase"] != "result" || finalMsg.Body["outcome"] != "pass" {
		t.Fatalf("final message body = %+v", finalMsg.Body)
	}
	if finalAcc == nil || finalAcc.State != "passed" || len(finalAcc.Items) != 2 || finalAcc.ElapsedSec != 42 {
		t.Fatalf("final acceptanceResult = %+v", finalAcc)
	}
	msgs, _ = s.Messages("group:demo")
	for _, m := range msgs {
		if m.Kind == "result" && m.Body["phase"] == "progress" {
			t.Fatalf("residual progress row after completion: %+v", m)
		}
	}
}

// T-330 C3: canceling or losing a running verification removes its progress row without residue.
func TestAcceptanceProgressRowRemovedOnCancelAndLoss(t *testing.T) {
	t.Run("cancel", func(t *testing.T) {
		s, _, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		task, _ := s.CreateTask("demo", store.NewTask{Title: "CancelVerify", Bot: "demo-dev-1"})
		ver := devToVerify(t, s, sp, task.ID)
		if err := s.CancelRun(ver.RunID); err != nil {
			t.Fatal(err)
		}
		msgs, _ := s.Messages("group:demo")
		for _, m := range msgs {
			if m.Kind == "result" && m.Body["phase"] == "progress" {
				t.Fatalf("residual progress row after cancel: %+v", m)
			}
		}
	})
	t.Run("pause", func(t *testing.T) {
		s, _, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		task, _ := s.CreateTask("demo", store.NewTask{Title: "PauseVerify", Bot: "demo-dev-1"})
		_ = devToVerify(t, s, sp, task.ID)
		if _, err := s.TaskAction(task.ID, "pause"); err != nil {
			t.Fatal(err)
		}
		msgs, _ := s.Messages("group:demo")
		for _, m := range msgs {
			if m.Kind == "result" && m.Body["phase"] == "progress" {
				t.Fatalf("residual progress row after pause: %+v", m)
			}
		}
	})
	t.Run("lost", func(t *testing.T) {
		s, c, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		task, _ := s.CreateTask("demo", store.NewTask{Title: "LostVerify", Bot: "demo-dev-1"})
		_ = devToVerify(t, s, sp, task.ID)
		c.add(store.RunLostAfter + time.Second)
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
		msgs, _ := s.Messages("group:demo")
		for _, m := range msgs {
			if m.Kind == "result" && m.Body["phase"] == "progress" {
				t.Fatalf("residual progress row after lost run sweep: %+v", m)
			}
		}
	})
}
