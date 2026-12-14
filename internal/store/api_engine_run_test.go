package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// T-217 C4: with the API engine's settings incomplete the task is held before dispatch (no run is handed
// to a space, so no request goes out) and says what is missing and where to fill it in. Saving the
// settings lets it start by itself.
func TestAPIEngineHeldUntilConfigured(t *testing.T) {
	s, _, sp, b := apiEngineSetup(t)
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Key: "sk-ant-0123456789abcdef"}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "needs model", Bot: b.ID})
	if err != nil {
		t.Fatal(err)
	}
	if run, err := s.NextRun(sp); err != nil || run != nil {
		t.Fatalf("dispatched without a model: %+v %v", run, err)
	}
	tasks, err := s.Tasks("demo")
	if err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, x := range tasks {
		if x.ID != task.ID {
			continue
		}
		found = true
		if x.EngineKey != "api" || x.EngineFailure != engine.FailureConfig ||
			!strings.Contains(x.Waiting, "缺 模型") || !strings.Contains(x.Waiting, "设置 → 引擎 → API 引擎") {
			t.Fatalf("held task %+v", x)
		}
	}
	if !found {
		t.Fatal("task not listed")
	}
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Model: "claude-opus-5-5"}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID || run.Engine.Key != "api" {
		t.Fatalf("after settings %+v %v", run, err)
	}
	if run.Engine.API == nil {
		t.Fatalf("missing API engine settings: %+v", run.Engine.API)
	}
}

// T-217 C2: a model API that stays unreachable stops the task where it is, with the cause and the way out;
// it does not go round the rework loop. An invalid key shows as an auth stop on the task.
func TestAPIEngineFailureParksTask(t *testing.T) {
	s, c, sp, b := apiEngineSetup(t)
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "openai", BaseURL: "https://llm.example.com/v1", Key: "sk-one-0123456789abcdef", Model: "gpt-5"}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "net", Bot: b.ID})
	run, _ := s.NextRun(sp)
	summary := "连不上模型 API（llm.example.com），试了 4 次都没成功：dial tcp: i/o timeout。请检查网络和 Base URL 后重试"
	for i := 0; i <= store.MaxAttempts; i++ {
		if i > 0 {
			c.add(30 * time.Second << (i - 1))
			run, _ = s.NextRun(sp)
			if run == nil {
				t.Fatal("missing automatic network retry", i)
			}
		}
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: summary, NoRetry: true, EngineFailure: engine.FailureNetwork}); err != nil {
			t.Fatal(err)
		}
	}
	got, _ := s.Task(task.ID)
	if got.State != "parked" || got.EngineFailure != engine.FailureNetwork || got.EngineKey != "api" || !strings.Contains(got.ParkedReason, "Base URL") || got.ReworkCount != 0 {
		t.Fatalf("after network stop %+v", got)
	}
	if again, _ := s.NextRun(sp); again != nil {
		t.Fatal("retried a network stop on its own")
	}
	msgs, _ := s.Messages("group:demo")
	var said bool
	for _, m := range msgs {
		if m.Author == "bot:"+b.ID && m.Kind == "result" {
			if h, _ := m.Body["headline"].(string); strings.Contains(h, "连不上模型 API") && strings.Contains(h, "我先停在这里") {
				said = true
			}
		}
	}
	if !said {
		t.Fatal("the bot did not say why it stopped")
	}

	// The person retries from the task: it runs again, and an invalid key now stops it as an auth stop.
	if _, err := s.TaskAction(task.ID, "retry"); err != nil {
		t.Fatal(err)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.TaskID != task.ID {
		t.Fatalf("retry %+v %v", next, err)
	}
	q := &engine.QuotaReport{Source: "api_auth", Raw: "HTTP 401：invalid api key", Account: "llm.example.com", Window: "api"}
	if err := s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "quota", Summary: "API key 无效或没有权限", Quota: q, EngineFailure: engine.FailureAuth}); err != nil {
		t.Fatal(err)
	}
	got, _ = s.Task(task.ID)
	if got.State != "parked" || got.EngineFailure != engine.FailureAuth || got.QuotaTarget == nil || got.QuotaTarget.Name != engine.APIEngineLabel {
		t.Fatalf("after auth stop %+v", got)
	}
}

// T-217 C3: a finished API engine run's tokens and cost go into the usage ledger under the API engine.
func TestAPIEngineUsageInLedger(t *testing.T) {
	s, _, sp, b := apiEngineSetup(t)
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Key: "sk-ant-0123456789abcdef", Model: "claude-opus-5-5"}); err != nil {
		t.Fatal(err)
	}
	// Whatever the bot's display engine says, the run is the API engine's.
	if err := store.ExecForTest(s, "UPDATE bots SET engine='自定义名字' WHERE id=?", b.ID); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "usage", Bot: b.ID})
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatalf("run %+v %v", run, err)
	}
	tokens := engine.TokenUsage{InputTokens: 24600, OutputTokens: 3200, CachedTokens: 14760, Model: "claude-opus-5-5", Known: true}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true, TokenUsage: tokens, CostUSD: 0.42}); err != nil {
		t.Fatal(err)
	}
	var eng, mdl string
	var in, out, cached int64
	var cost float64
	if err := store.QueryRowForTest(s, "SELECT engine, model, tokens_in, tokens_out, tokens_cached, cost FROM usage_ledger WHERE run_id=?", run.RunID).
		Scan(&eng, &mdl, &in, &out, &cached, &cost); err != nil {
		t.Fatal(err)
	}
	if eng != engine.APIEngineLabel || mdl != "claude-opus-5-5" || in != 24600 || out != 3200 || cached != 14760 || cost != 0.42 {
		t.Fatalf("ledger %s %s %d %d %d %v", eng, mdl, in, out, cached, cost)
	}
	u, err := s.TaskUsage(task.ID)
	if err != nil || u.Input != 24600 || u.Cost != 0.42 {
		t.Fatalf("task usage %+v %v", u, err)
	}
}
