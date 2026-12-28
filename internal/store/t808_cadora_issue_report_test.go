package store_test

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func t808Space(t *testing.T) (*store.Store, string) {
	t.Helper()
	s, _, _, _ := spaceSetup(t)
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "inv-box", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	if _, err := s.AddBoundBot("demo", "dev", "调查", sp, "claude"); err != nil {
		t.Fatal(err)
	}
	return s, sp
}

func t808Finish(t *testing.T, s *store.Store, sp, report string) string {
	t.Helper()
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Kind != "investigate" {
		t.Fatalf("run = %+v %v", run, err)
	}
	var rep model.Investigation
	if err := json.Unmarshal([]byte(report), &rep); err != nil {
		t.Fatal(err)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Investigation: &rep}); err != nil {
		t.Fatal(err)
	}
	return run.RunID
}

func t808Reports(t *testing.T, s *store.Store, taskID string) []store.Report {
	t.Helper()
	all, err := s.PendingReports()
	if err != nil {
		t.Fatal(err)
	}
	return slices.DeleteFunc(all, func(r store.Report) bool { return r.TaskID != taskID })
}

// C2 (guard): a report that names no cadora issue, as an older space program sends it, is routed as before.
func TestInvestigationWithoutCadoraIssueUnchanged(t *testing.T) {
	s, sp := t808Space(t)
	task, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "页面加载超时"})
	if err != nil {
		t.Fatal(err)
	}
	t808Finish(t, s, sp, `{"conclusion":"历史接口没走索引。","reproduction":"打开历史页","evidence_level":"machine",
		"proposals":[{"title":"加索引","brief":"加索引","criteria":["当打开历史页时，应在 1 秒内显示"],"confidence":"high"},{"title":"换数据库","brief":"也许","confidence":"low"}],
		"questions":[{"question":"要不要分页？","options":[{"label":"分页"},{"label":"不分页"}]}]}`)

	got, _ := s.Task(task.ID)
	if got.State != "done" || got.Summary != "历史接口没走索引。" || len(got.Flags) != 0 {
		t.Fatalf("task = %+v", got)
	}
	if reps := t808Reports(t, s, task.ID); len(reps) != 0 {
		t.Fatalf("extra notice: %+v", reps)
	}
	ms, _ := s.Messages("pm:demo")
	var cards []model.Message
	for _, m := range ms {
		if m.Kind == "investigation" {
			cards = append(cards, m)
		}
	}
	if len(cards) != 1 {
		t.Fatalf("cards = %+v", cards)
	}
	report := cards[0].Body["report"].(map[string]any)
	var keys []string
	for k := range report {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	if want := []string{"conclusion", "evidence", "evidence_level", "memories", "need_evidence", "proposals", "questions", "reproduction"}; !slices.Equal(keys, want) {
		t.Fatalf("card report keys = %v", keys)
	}
	routed := cards[0].Body["routed"].(map[string]any)
	if len(routed["tasks"].([]any)) != 1 || len(routed["decisions"].([]any)) != 2 {
		t.Fatalf("routed = %+v", routed)
	}
}

// Each investigation run that blames cadora is reported once; a later run replaces an earlier finding.
func TestCadoraIssueReportedOncePerRun(t *testing.T) {
	s, sp := t808Space(t)
	task, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "任务一直不开始"})
	if err != nil {
		t.Fatal(err)
	}
	blames := `{"conclusion":"派工漏掉了它。","cadora_issue":{"kind":"bug","reason":"派工没有重试"}}`
	run := t808Finish(t, s, sp, blames)
	reps := t808Reports(t, s, task.ID)
	if len(reps) != 1 || reps[0].Key != "cadora_issue:"+run || reps[0].Conversation != "pm:demo" {
		t.Fatalf("reports = %+v", reps)
	}
	if got, _ := s.Task(task.ID); !slices.Contains(got.Flags, "pm_cadora_issue:"+run) {
		t.Fatalf("flags = %v", got.Flags)
	}
	if err := s.MarkReported(task.ID, reps[0].Key); err != nil {
		t.Fatal(err)
	}
	if reps := t808Reports(t, s, task.ID); len(reps) != 0 {
		t.Fatalf("reported twice: %+v", reps)
	}

	followUp := func() {
		t.Helper()
		if _, err := s.StartInvestigation("demo", store.NewInvestigation{Question: "再看看", FollowUp: task.ID}); err != nil {
			t.Fatal(err)
		}
		// The follow-up clears what was reported: the old finding must not come back while it runs.
		if reps := t808Reports(t, s, task.ID); len(reps) != 0 {
			t.Fatalf("old finding reported again: %+v", reps)
		}
	}
	followUp()
	second := t808Finish(t, s, sp, blames)
	if reps := t808Reports(t, s, task.ID); second == run || len(reps) != 1 || reps[0].Key != "cadora_issue:"+second {
		t.Fatalf("reports after a follow-up = %+v", reps)
	}
	followUp()
	t808Finish(t, s, sp, `{"conclusion":"其实是项目配置写错了。"}`)
	if reps := t808Reports(t, s, task.ID); len(reps) != 0 {
		t.Fatalf("withdrawn finding reported: %+v", reps)
	}
	followUp()
	t808Finish(t, s, sp, blames)
	if err := s.FinishCadoraIssueReport(task.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); strings.Contains(strings.Join(got.Flags, ","), "pm_cadora_issue") {
		t.Fatalf("flag left: %v", got.Flags)
	}
}
