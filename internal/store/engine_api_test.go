package store_test

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

func apiErrCode(err error) string {
	var e *store.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

func claudeChoice(t *testing.T, s *store.Store) store.EngineChoice {
	t.Helper()
	list, err := s.Engines()
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range list {
		if e.Key == "claude" {
			return e
		}
		if strings.HasSuffix(e.Key, " API") {
			t.Fatalf("API account listed as an engine: %+v", e)
		}
	}
	t.Fatal("no claude")
	return store.EngineChoice{}
}

// C5: without a key API mode is not the default, cannot be turned on, and the refusal points to Settings.
func TestEngineAPIModeNeedsKey(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	c := claudeChoice(t, s)
	if c.API == nil || c.API.Mode != "cli" || c.API.Ready || c.API.HasKey {
		t.Fatalf("default api view %+v", c.API)
	}
	_, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api"})
	if apiErrCode(err) != store.ErrAPIKeyMissing || !strings.Contains(err.Error(), "设置 → 引擎") {
		t.Fatalf("api mode without a key: %v", err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "t", Bot: "demo-dev-1"})
	if err := s.SetTaskEngineMode(task.ID, "api", "me"); apiErrCode(err) != store.ErrAPIKeyMissing {
		t.Fatalf("task switch without a key: %v", err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Engine.API != nil {
		t.Fatalf("default run must use the CLI: %+v %v", run, err)
	}
}

// C1 + C2: API mode with a key is saved, shown as API, and runs carry the API settings; the key is never
// shown or kept with the run.
func TestEngineAPIModeRuns(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	view, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api", Key: "sk-secret-1", Model: "claude-sonnet-5-5"})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(view)
	if view.Mode != "api" || !view.HasKey || strings.Contains(string(raw), "sk-secret-1") {
		t.Fatalf("view %s", raw)
	}
	c := claudeChoice(t, s)
	raw, _ = json.Marshal(c)
	if c.API.Mode != "api" || len(c.APISpaces) != 1 || c.APISpaces[0].State != "ok" || strings.Contains(string(raw), "sk-secret-1") {
		t.Fatalf("engine choice %s", raw)
	}
	// An empty key on a later save keeps the saved one.
	if v, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api", Model: "claude-sonnet-5-5"}); err != nil || !v.HasKey {
		t.Fatalf("resave: %+v %v", v, err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "api task", Bot: "demo-dev-1"})
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(run, err)
	}
	if run.Engine.Key != "claude" || run.Engine.API == nil || !run.Engine.API.APIOn() || run.Engine.API.Key != "sk-secret-1" || run.Engine.API.Model != "claude-sonnet-5-5" {
		t.Fatalf("spec engine %+v %+v", run.Engine, run.Engine.API)
	}
	kept, _ := s.RunSpecOf(run.RunID)
	if strings.Contains(string(kept), "sk-secret-1") || !strings.Contains(string(kept), `"mode":"api"`) {
		t.Fatalf("kept spec %s", kept)
	}
	msgs, _ := s.Messages("group:demo")
	found := false
	for _, m := range msgs {
		b, _ := json.Marshal(m.Body)
		if strings.Contains(string(b), "sk-secret-1") {
			t.Fatal("key in chat")
		}
		found = found || strings.Contains(string(b), "Claude Code API")
	}
	if !found {
		t.Fatal("start message does not say the API is used")
	}
	_ = task
	// Back to the CLI: the next run uses it again.
	if _, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "cli"}); err != nil {
		t.Fatal(err)
	}
	if c := claudeChoice(t, s); c.API.Mode != "cli" || !c.API.HasKey {
		t.Fatalf("cli again: %+v", c.API)
	}
}

// C3: the CLI ran out of quota; the person switches the task to the API and it continues at once.
func TestTaskSwitchesToAPIAfterCLIQuota(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Key: "sk-k"}); err != nil {
		t.Fatal(err)
	}
	if ch := claudeChoice(t, s); ch.API.Mode != "cli" {
		t.Fatal("a key alone must not turn API mode on")
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "stuck", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	if run.Engine.API != nil {
		t.Fatal("CLI expected")
	}
	reset := c.t.Add(3 * time.Hour).UnixMilli()
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit", ResetAt: reset, Pushed: true}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); got.State != "parked" {
		t.Fatalf("state %s", got.State)
	}
	if next, _ := s.NextRun(sp); next != nil {
		t.Fatal("ran while the CLI is out")
	}
	if err := s.SetTaskEngineMode(task.ID, "api", "me"); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "ready" || got.EngineMode != "api" {
		t.Fatalf("after switch %+v", got)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.Engine.API == nil || next.Engine.API.Key != "sk-k" {
		t.Fatalf("api run %+v %v", next, err)
	}
	if next.Repo.Branch != run.Repo.Branch || next.Engine.SessionID != "" {
		t.Fatalf("same branch, no CLI session: %+v", next.Engine)
	}
	msgs, _ := s.Messages("group:demo")
	user := false
	for _, m := range msgs {
		b, _ := json.Marshal(m.Body)
		user = user || (m.Author == "user" && strings.Contains(string(b), "改用 Claude Code API"))
	}
	if !user {
		t.Fatal("no user bubble for the switch")
	}
}

// C4: an invalid key stops the task where it is, with the reason and a way out, and no automatic retry.
func TestAPIAuthFailureStopsWithoutRetry(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api", Key: "sk-bad"}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "auth", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	q := &engine.QuotaReport{Source: "api_auth", Raw: "HTTP 401：invalid x-api-key", Account: "api.anthropic.com", Window: "api"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "API key 无效或没有权限：invalid x-api-key", Quota: q}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	for _, part := range []string{"Claude Code API", "拒绝了 API key", "不会自动重试", "HTTP 401", run.RunID, "更新 API key"} {
		if !strings.Contains(got.ParkedReason, part) {
			t.Fatalf("missing %q in %q", part, got.ParkedReason)
		}
	}
	if got.QuotaTarget == nil || got.QuotaTarget.Name != "Claude Code API" {
		t.Fatalf("no way to lift it in place: %+v", got.QuotaTarget)
	}
	msgs, _ := s.Messages("group:demo")
	said := false
	for _, m := range msgs {
		b, _ := json.Marshal(m.Body)
		said = said || strings.Contains(string(b), "API key 无效")
	}
	if !said {
		t.Fatal("no chat line with the reason")
	}
	// Days later nothing retried by itself.
	c.add(48 * time.Hour)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if next, _ := s.NextRun(sp); next != nil {
		t.Fatal("retried an invalid key on its own")
	}
	// A new key is the way out: the task continues.
	if _, err := s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api", Key: "sk-good"}); err != nil {
		t.Fatal(err)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.Engine.API.Key != "sk-good" || next.TaskID != task.ID {
		t.Fatalf("after new key %+v %v", next, err)
	}
}

// A rate-limited API waits for the time the API gave, on its own account; the CLI account is not touched.
func TestAPIRateLimitWaitsOnItsOwnAccount(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveEngineAPI("claude", store.EngineAPIInput{Mode: "api", Key: "sk"})
	task, _ := s.CreateTask("demo", store.NewTask{Title: "rl", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	at := c.t.Add(2 * time.Minute).UnixMilli()
	q := &engine.QuotaReport{Source: "api_rate_limit", Raw: "HTTP 429：rate limited", Account: "api.anthropic.com", Window: "api"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "API 被限流", Quota: q, ResetAt: at}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if !strings.Contains(got.ParkedReason, "429") || !strings.Contains(got.ParkedReason, "12:02") {
		t.Fatal(got.ParkedReason)
	}
	ch := claudeChoice(t, s)
	if len(ch.Spaces) != 1 || ch.Spaces[0].State != "ok" || ch.APISpaces[0].State != "limited" {
		t.Fatalf("accounts %+v / %+v", ch.Spaces, ch.APISpaces)
	}
}
