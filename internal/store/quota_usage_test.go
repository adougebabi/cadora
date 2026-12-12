package store_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

func finishDev(t *testing.T, s *store.Store, sp, bot string, r store.RunResult) string {
	t.Helper()
	if _, err := s.CreateTask("demo", store.NewTask{Title: "work " + bot, Bot: bot}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	for err == nil && run != nil && run.Kind != "dev" {
		// Earlier tasks' verification and merge runs come first: let them pass.
		if err = s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded"}); err == nil {
			run, err = s.NextRun(sp)
		}
	}
	if err != nil || run == nil {
		t.Fatal(run, err)
	}
	if err := s.FinishRun(sp, run.RunID, r); err != nil {
		t.Fatal(err)
	}
	return run.RunID
}

// C1 + C3: a bot sees its engine's usage over a window; unknown stays unknown with its reason; the
// account lists each bot that used it.
func TestQuotaUsagePerBot(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	other, err := s.AddBot("demo", "dev", "阿二", "claude")
	if err != nil {
		t.Fatal(err)
	}
	u := 0.42
	finishDev(t, s, sp, "demo-dev-1", store.RunResult{Outcome: "succeeded", TokenUsage: engine.TokenUsage{InputTokens: 1000, OutputTokens: 200, Known: true},
		Windows: []engine.QuotaWindow{{Name: "five_hour", Utilization: &u, Status: "allowed", ResetAt: c.t.Add(time.Hour).UnixMilli()}}})
	c.add(time.Minute)
	finishDev(t, s, sp, other.ID, store.RunResult{Outcome: "succeeded", TokenUsage: engine.TokenUsage{InputTokens: 300, OutputTokens: 50, Known: true}})
	c.add(time.Minute)
	finishDev(t, s, sp, other.ID, store.RunResult{Outcome: "failed", Summary: "crashed"})

	q, err := s.BotQuota(context.Background(), "demo-dev-1", "")
	if err != nil {
		t.Fatal(err)
	}
	if q.Window.Key != "5h" || q.Window.End-q.Window.Start != (5*time.Hour).Milliseconds() {
		t.Fatalf("window %+v", q.Window)
	}
	if q.Usage.Input != 1000 || q.Usage.Output != 200 || q.Usage.UnknownRuns != 0 || len(q.Accounts) != 1 {
		t.Fatalf("usage %+v accounts %d", q.Usage, len(q.Accounts))
	}
	a := q.Accounts[0]
	if a.State != "ok" || len(a.Windows) != 1 || *a.Windows[0].Utilization != 0.42 || a.SpaceName != "My VPS" {
		t.Fatalf("account %+v", a)
	}
	if len(a.Bots) != 2 || a.Bots[0].BotID != "demo-dev-1" || a.Bots[0].Input != 1000 || a.Bots[1].BotID != other.ID || a.Bots[1].Input != 300 {
		t.Fatalf("per bot %+v", a.Bots)
	}
	// The failed run reported nothing: counted as unknown with why, not as zero tokens.
	if b := a.Bots[1]; b.Runs != 2 || b.KnownRuns != 1 || b.UnknownRuns != 1 || !strings.Contains(b.UnknownReason, "没有返回 token 用量") {
		t.Fatalf("unknown %+v", b)
	}
	o, err := s.BotQuota(context.Background(), other.ID, "7d")
	if err != nil || o.Usage.UnknownRuns != 1 || o.Usage.UnknownReason == "" || o.Window.Label != "近 7 天" {
		t.Fatal(o, err)
	}
	p, err := s.ProjectQuota(context.Background(), "demo", "24h")
	if err != nil || len(p.Accounts) != 1 || len(p.Accounts[0].Bots) != 2 || p.Accounts[0].Total.Input != 1300 {
		t.Fatal(p, err)
	}
	// Out of the window: nothing counted, but the last reported windows still show, with their time.
	c.add(6 * time.Hour)
	q, _ = s.BotQuota(context.Background(), "demo-dev-1", "5h")
	if q.Usage.Runs != 0 || len(q.Accounts) != 1 || q.Accounts[0].State != "ok" || q.Accounts[0].CheckedAt == 0 {
		t.Fatalf("%+v", q)
	}
}

func TestQuotaUsageUnknownEngineWindows(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	q, err := s.BotQuota(context.Background(), "demo-dev-1", "5h")
	if err != nil || len(q.Accounts) != 1 || q.Accounts[0].State != "unknown" || q.Accounts[0].Reason == "" || q.Usage.Runs != 0 {
		t.Fatalf("%+v %v", q, err)
	}
}

// C2: a limit keeps the evidence on the bot's record, marked as the engine's own report or cadora's estimate.
func TestQuotaUsageLimitEvidence(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	left, limit := 0., 100.
	raw := `{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}`
	q := &engine.QuotaReport{Source: "rate_limit_event", RawEvent: raw, Account: "team-1", Window: "five_hour", Remaining: &left, Limit: &limit, Unit: "%"}
	runID := finishDev(t, s, sp, "demo-dev-1", store.RunResult{Outcome: "quota", Quota: q, ResetAt: c.t.Add(time.Hour).UnixMilli()})
	got, err := s.BotQuota(context.Background(), "demo-dev-1", "5h")
	if err != nil || len(got.Limits) != 1 {
		t.Fatal(got, err)
	}
	e := got.Limits[0]
	if e.RunID != runID || e.Source != "engine" || e.Kind != "rate_limit_event" || !strings.Contains(e.Raw, raw) || !strings.Contains(e.Detail, "5 小时窗口") {
		t.Fatalf("%+v", e)
	}
	if a := got.Accounts[0]; a.State != "limited" || a.LimitSource != "engine" || a.Account != "team-1" || got.Usage.UnknownRuns != 1 {
		t.Fatalf("%+v %+v", a, got.Usage)
	}

	// Matching words in an error is cadora's own judgement.
	s2, c2, sp2, _ := spaceSetup(t)
	s2.AssignSpace("demo", sp2)
	finishDev(t, s2, sp2, "demo-dev-1", store.RunResult{Outcome: "quota", Summary: "You've hit your usage limit", Quota: &engine.QuotaReport{Source: "text", Raw: "You've hit your usage limit"}, ResetAt: c2.t.Add(time.Hour).UnixMilli()})
	got, _ = s2.BotQuota(context.Background(), "demo-dev-1", "5h")
	if len(got.Limits) != 1 || got.Limits[0].Source != "local" || got.Limits[0].Raw != "You've hit your usage limit" {
		t.Fatalf("%+v", got.Limits)
	}
}

// C4: statistics that cannot be written do not fail the run, and slow reads time out on their own.
func TestQuotaUsageFailureDoesNotFailRun(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	store.SetStatsFault(func(string) error { return errors.New("disk full") })
	defer store.SetStatsFault(nil)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "keeps going", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, TokenUsage: engine.TokenUsage{InputTokens: 10, Known: true}}); err != nil {
		t.Fatalf("finish failed because of statistics: %v", err)
	}
	got, _ := s.Task(task.ID)
	if got.State == "developing" || got.State == "parked" {
		t.Fatalf("task did not move on: %s", got.State)
	}
	runs, _ := s.Runs(task.ID)
	if len(runs) == 0 || runs[len(runs)-1].Kind != "dev" || runs[len(runs)-1].State != "succeeded" {
		t.Fatalf("%+v", runs)
	}
	q, err := s.BotQuota(context.Background(), "demo-dev-1", "5h")
	if err != nil || q.Usage.Runs != 0 {
		t.Fatalf("the failed write was not undone: %+v %v", q, err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = s.BotQuota(ctx, "demo-dev-1", "5h")
	var se *store.Error
	if !errors.As(err, &se) || se.Status != 504 {
		t.Fatalf("want a timeout error, got %v", err)
	}
}
