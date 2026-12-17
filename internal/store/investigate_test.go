package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func TestInvestigationFlow(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	code, _ := s.CreateInvite()
	tx, _, err := s.JoinSpace(code, "tx-vps", 1, []string{"prod"}, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddBoundBot("demo", "dev", "调查", tx, "claude"); err != nil {
		t.Fatal(err)
	}
	s.Remember("demo", "线上部署在 tx-vps，compose 在 /srv/app", nil, "", "pm", false)
	msg, _ := s.PostUserMessage("pm:demo", "我经常加载超时，分析下", "")

	task, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "我经常加载超时，分析下", Hints: []string{"线上在 tx-vps"}, Space: "prod", Conversation: "pm:demo", Message: msg.ID})
	if err != nil {
		t.Fatal(err)
	}
	if task.Kind != "investigate" || task.State != "ready" {
		t.Fatalf("task = %+v", task)
	}
	// The project's own space does not know investigations, and he named another one anyway.
	if r, _ := s.NextRun(vps); r != nil {
		t.Fatalf("wrong space took it: %+v", r)
	}
	run, err := s.NextRun(tx)
	if err != nil || run == nil || run.Kind != "investigate" || !run.Engine.ReadOnly {
		t.Fatalf("run = %v %+v", err, run)
	}
	for _, want := range []string{"我经常加载超时", "/srv/app", store.OutPlaceholder + "/report.json", "不要改仓库"} {
		if !strings.Contains(run.Brief, want) {
			t.Fatalf("brief misses %q:\n%s", want, run.Brief)
		}
	}
	if got, _ := s.Task(task.ID); got.State != "investigating" {
		t.Fatalf("state = %s", got.State)
	}

	rep := &model.Investigation{
		Conclusion:    "超时集中在 /api/history，没走索引。",
		EvidenceLevel: "machine",
		Evidence:      []model.InvestigationEvidence{{File: "evidence/slow.txt", Note: "慢请求统计", Artifact: "a1"}},
		Proposals: []model.InvestigationProposal{
			{Title: "给 messages 加索引", Brief: "加索引", Criteria: []string{"当会话有 1 万条消息时，应在 500ms 内返回"}, Confidence: "high"},
			{Title: "换数据库", Brief: "也许换 Postgres", Confidence: "maybe"},
		},
		Questions: []model.InvestigationQuestion{{Question: "历史消息要不要分页？", Options: []model.Option{{Label: "分页", Recommended: true}, {Label: "不分页"}}}},
		Memories:  []string{"日志用 docker logs app-api 看"},
	}
	if err := s.FinishRun(tx, run.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Investigation: rep}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "done" || !strings.Contains(got.Summary, "索引") {
		t.Fatalf("after report: %+v", got)
	}
	ms, _ := s.Messages("pm:demo")
	var card *model.Message
	for i := range ms {
		if ms[i].Kind == "investigation" {
			card = &ms[i]
		}
	}
	if card == nil {
		t.Fatal("no investigation card in the PM chat")
	}
	routed, _ := card.Body["routed"].(map[string]any)
	if routed == nil || len(routed["tasks"].([]any)) != 1 || len(routed["decisions"].([]any)) != 2 || len(routed["memories"].([]any)) != 1 {
		t.Fatalf("routed = %+v", card.Body["routed"])
	}
	fix, _ := s.Task(routed["tasks"].([]any)[0].(string))
	if fix.Kind != "dev" || fix.Title != "给 messages 加索引" || len(fix.Criteria) != 1 {
		t.Fatalf("fix task = %+v", fix)
	}
	// Fixes it leads to report back to the same chat; the investigation itself does not (its card did).
	reps, _ := s.PendingReports()
	for _, r := range reps {
		if r.TaskID == task.ID {
			t.Fatalf("investigation reported again: %+v", r)
		}
	}
	if fs, _ := s.Facts("demo", 10); len(fs) != 1 {
		t.Fatalf("a suggested memory must wait for him: %+v", fs)
	}

	// He takes the doubtful proposal after all.
	ds, _ := s.Decisions("open")
	var doubt string
	for _, d := range ds {
		if strings.Contains(d.Question, "换数据库") {
			doubt = d.ID
		}
	}
	if doubt == "" {
		t.Fatalf("no decision for the doubtful proposal: %+v", ds)
	}
	if _, err := s.Decide(doubt, "create"); err != nil {
		t.Fatal(err)
	}
	tasks, _ := s.Tasks("demo")
	found := false
	for _, x := range tasks {
		found = found || x.Title == "换数据库"
	}
	if !found {
		t.Fatal("choosing 建任务 must create the task")
	}

	// A follow-up with more evidence goes back to the same investigation.
	if _, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "日志贴给你：timeout after 30s", FollowUp: task.ID}); err != nil {
		t.Fatal(err)
	}
	again, _ := s.NextRun(tx)
	if again == nil || again.TaskID != task.ID || !strings.Contains(again.Brief, "timeout after 30s") {
		t.Fatalf("follow-up run = %+v", again)
	}
	// No report this time: back to the queue with the reason.
	if err := s.FinishRun(tx, again.RunID, store.RunResult{Outcome: "failed", Summary: "没有写出 report.json"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); got.State != "ready" || !strings.Contains(got.LastReport, "report.json") || !strings.Contains(got.LastReport, "timeout after 30s") {
		t.Fatalf("after a failed investigation: %+v", got)
	}
}
