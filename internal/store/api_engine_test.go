package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

func apiEngineProject(t *testing.T) (*store.Store, *clock, string) {
	t.Helper()
	s := open(t)
	c := &clock{t: time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)}
	s.Now = c.now
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "My VPS", 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "codex", "api"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	return s, c, sp
}

func apiEngineSetup(t *testing.T) (*store.Store, *clock, string, *model.Bot) {
	t.Helper()
	s, c, sp := apiEngineProject(t)
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Key: "test-key", Model: "test-model"}); err != nil {
		t.Fatal(err)
	}
	b, err := s.AddBot("demo", "dev", "API bot", engine.APIEngineKey)
	if err != nil {
		t.Fatal(err)
	}
	// The API bot is the project's only dev bot, so a limit keeps the task with it (no stand-in, T-158).
	off := false
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Enabled: &off}); err != nil {
		t.Fatal(err)
	}
	return s, c, sp, b
}

func engineChoices(t *testing.T, s *store.Store) map[string]store.EngineChoice {
	t.Helper()
	list, err := s.Engines()
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]store.EngineChoice{}
	for _, e := range list {
		out[e.Key] = e
	}
	return out
}

func accountState(t *testing.T, s *store.Store, spaceID, name string) model.EngineState {
	t.Helper()
	spaces, err := s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, sp := range spaces {
		if sp.ID != spaceID {
			continue
		}
		for _, e := range sp.Engines {
			if e.Name == name {
				return e
			}
		}
	}
	t.Fatalf("no %s account on %s", name, spaceID)
	return model.EngineState{}
}

// C1: the engine list has four built-in engines, the API engine one of them on an equal footing.
func TestAPIEngineListedAsFourthBuiltin(t *testing.T) {
	s, _, _ := apiEngineProject(t)
	list, err := s.Engines()
	if err != nil {
		t.Fatal(err)
	}
	var builtin []string
	for _, e := range list {
		if e.Builtin {
			builtin = append(builtin, e.Key+"="+e.Label)
		}
	}
	if got := strings.Join(builtin, ","); got != "claude=Claude Code,codex=Codex,antigravity=Antigravity,api=API 引擎" {
		t.Fatalf("built-in engines: %s", got)
	}
	api := engineChoices(t, s)["api"]
	if api.API == nil || api.API.Ready || api.API.HasKey || api.API.Protocol != "anthropic" || len(api.Spaces) != 1 || api.Spaces[0].State != "missing" {
		t.Fatalf("unconfigured API engine: %+v %+v", api, api.API)
	}
	raw, _ := json.Marshal(api)
	for _, part := range []string{`"key":"api"`, `"builtin":true`, `"baseUrl":""`, `"model":""`, `"hasKey":false`} {
		if !strings.Contains(string(raw), part) {
			t.Fatalf("missing %s in %s", part, raw)
		}
	}
	// The key is reserved: no engine defined in the app can take it.
	if _, err := s.SaveCustomEngine(engine.CustomDef{Key: "api", Command: "echo {prompt}"}); err == nil {
		t.Fatal("custom engine took the API engine's key")
	}
}

// C2 + C3: the four settings persist; reading them back gives the same values and a masked key, never the key.
func TestAPIEngineSettingsPersistMasked(t *testing.T) {
	s, _, sp := apiEngineProject(t)
	const key = "sk-ant-secret-0123456789abcd"
	in := store.EngineAPIInput{Protocol: "openai", BaseURL: "https://llm.example.com/v1/", Key: key, Model: "gpt-5"}
	view, err := s.SaveEngineAPI("api", in)
	if err != nil {
		t.Fatal(err)
	}
	if view.Protocol != "openai" || view.BaseURL != "https://llm.example.com/v1" || view.Model != "gpt-5" || !view.HasKey || !view.Ready || view.KeyMasked != "••••abcd" {
		t.Fatalf("view %+v", view)
	}
	raw, _ := json.Marshal(engineChoices(t, s)["api"])
	if strings.Contains(string(raw), key) || !strings.Contains(string(raw), `"keyMasked":"••••abcd"`) || !strings.Contains(string(raw), `"protocol":"openai"`) {
		t.Fatalf("engine list %s", raw)
	}
	if st := accountState(t, s, sp, "API 引擎"); st.State != "ok" {
		t.Fatalf("configured account %+v", st)
	}
	// A save without a key keeps the saved one.
	view, err = s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Model: "claude-opus-5-5"})
	if err != nil || !view.HasKey || view.Protocol != "anthropic" || view.Model != "claude-opus-5-5" {
		t.Fatalf("resave %+v %v", view, err)
	}
	// Bad input is refused.
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "gemini"}); apiErrCode(err) != "INVALID" {
		t.Fatalf("protocol: %v", err)
	}
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{BaseURL: "ftp://x"}); apiErrCode(err) != "BAD_URL" {
		t.Fatalf("url: %v", err)
	}
	// Clearing the key: the engine is no longer usable anywhere.
	if view, err := s.SaveEngineAPI("api", store.EngineAPIInput{BaseURL: "https://api.anthropic.com", Model: "m", ClearKey: true}); err != nil || view.HasKey || view.Ready {
		t.Fatalf("clear %+v %v", view, err)
	}
	if st := accountState(t, s, sp, "API 引擎"); st.State != "missing" {
		t.Fatalf("account without key %+v", st)
	}
}

// C3: a run of the API engine gets its settings with the key; the spec kept with the run, the run log and the
// chat never contain the key.
func TestAPIEngineRunKeepsKeyOut(t *testing.T) {
	s, _, sp, b := apiEngineSetup(t)
	const key = "sk-ant-secret-run-0123456789"
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "anthropic", BaseURL: "https://api.anthropic.com", Key: key, Model: "claude-opus-5-5"}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "api engine task", Bot: b.ID})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID {
		t.Fatalf("run %+v %v", run, err)
	}
	if run.Engine.Key != "api" || run.Engine.API == nil || run.Engine.API.Key != key || run.Engine.API.Protocol != "anthropic" || run.Engine.API.Model != "claude-opus-5-5" {
		t.Fatalf("spec %+v %+v", run.Engine, run.Engine.API)
	}
	kept, _ := s.RunSpecOf(run.RunID)
	if strings.Contains(string(kept), key) || !strings.Contains(string(kept), `"key":"api"`) {
		t.Fatalf("kept spec %s", kept)
	}
	if _, err := s.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "log", Text: "API 引擎：api.anthropic.com · claude-opus-5-5 · anthropic 接口（不启动 CLI）"}}); err != nil {
		t.Fatal(err)
	}
	lines, _ := s.RunLog(run.RunID, 0)
	if strings.Contains(strings.Join(lines, "\n"), key) {
		t.Fatal("key in run log")
	}
	msgs, _ := s.Messages("group:demo")
	for _, m := range msgs {
		b, _ := json.Marshal(m.Body)
		if strings.Contains(string(b), key) {
			t.Fatal("key in chat")
		}
	}
}

// C4: a rate limit or an empty balance of the API engine is recorded on the API engine's own account, with
// its evidence, apart from the CLI engines; it can be lifted there, and a new key lifts a balance pause.
func TestAPIEngineLimitsOnItsOwnAccount(t *testing.T) {
	s, c, sp, b := apiEngineSetup(t)
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "openai", BaseURL: "https://llm.example.com/v1", Key: "sk-one-0123456789abcdef", Model: "gpt-5"}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "rate", Bot: b.ID})
	run, _ := s.NextRun(sp)
	at := c.t.Add(2 * time.Minute).UnixMilli()
	q := &engine.QuotaReport{Source: "api_rate_limit", Raw: "HTTP 429：rate limited", Account: "llm.example.com", Window: "api"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "API 被限流", Quota: q, ResetAt: at}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !strings.Contains(got.ParkedReason, "API 引擎") || !strings.Contains(got.ParkedReason, "429") {
		t.Fatalf("parked %s %q", got.State, got.ParkedReason)
	}
	if got.QuotaTarget == nil || got.QuotaTarget.Name != "API 引擎" {
		t.Fatalf("lift target %+v", got.QuotaTarget)
	}
	api := accountState(t, s, sp, "API 引擎")
	if api.State != "limited" || api.LimitReason == "" {
		t.Fatalf("api account %+v", api)
	}
	for _, cli := range []string{"Claude Code", "Codex"} {
		if st := accountState(t, s, sp, cli); st.State != "ok" {
			t.Fatalf("%s touched by the API engine's limit: %+v", cli, st)
		}
	}
	ch := engineChoices(t, s)
	if ch["api"].Spaces[0].State != "limited" || ch["claude"].Spaces[0].State != "ok" {
		t.Fatalf("engine list %+v / %+v", ch["api"].Spaces, ch["claude"].Spaces)
	}
	// Lifted in place: the person's lift is recorded and the task runs again.
	if err := s.ResetQuota(sp, "API 引擎", "me", 0); err != nil {
		t.Fatal(err)
	}
	if st := accountState(t, s, sp, "API 引擎"); st.State != "ok" || len(st.Resets) == 0 || st.Resets[0].User != "me" {
		t.Fatalf("after lift %+v", st)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.TaskID != task.ID || next.Engine.Key != "api" {
		t.Fatalf("after lift %+v %v", next, err)
	}

	// No balance: no automatic retry; a new key is the way out.
	q = &engine.QuotaReport{Source: "api_balance", Raw: "HTTP 402：insufficient balance", Account: "llm.example.com", Window: "api"}
	if err := s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "quota", Summary: "API 账户余额不足", Quota: q}); err != nil {
		t.Fatal(err)
	}
	c.add(48 * time.Hour)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if again, _ := s.NextRun(sp); again != nil {
		t.Fatal("retried an empty balance on its own")
	}
	if st := accountState(t, s, sp, "Claude Code"); st.State != "ok" {
		t.Fatalf("CLI account %+v", st)
	}
	if _, err := s.SaveEngineAPI("api", store.EngineAPIInput{Protocol: "openai", BaseURL: "https://llm.example.com/v1", Key: "sk-two-0123456789abcdef", Model: "gpt-5"}); err != nil {
		t.Fatal(err)
	}
	again, err := s.NextRun(sp)
	if err != nil || again == nil || again.TaskID != task.ID || again.Engine.API.Key != "sk-two-0123456789abcdef" {
		t.Fatalf("after new key %+v %v", again, err)
	}
}

func TestBotAPIEngineSelection(t *testing.T) {
	s, _, _ := apiEngineProject(t)
	api, cli := "api", "codex"
	roles := []string{"dev", "design", "verify"} // PM takes only API engine instances (TestPMUsesAPIEngineInstances)
	for _, role := range roles {
		if _, err := s.AddBot("demo", role, role, api); err == nil || !strings.Contains(err.Error(), "设置 → 引擎") {
			t.Fatalf("%s unconfigured add: %v", role, err)
		}
	}
	for _, patch := range []store.BotPatch{{Engine: &api}, {Fallback: &api}} {
		if _, err := s.UpdateBot("demo-dev-1", patch); err == nil || !strings.Contains(err.Error(), "设置 → 引擎") {
			t.Fatalf("unconfigured edit: %v", err)
		}
	}
	if _, err := s.SaveEngineAPI(api, store.EngineAPIInput{Protocol: "openai", BaseURL: "https://example.com/v1", Key: "test-key", Model: "test-model"}); err != nil {
		t.Fatal(err)
	}
	for _, role := range roles {
		b, err := s.AddBot("demo", role, role, api)
		if err != nil || b.EngineKey != api || b.Engine != engine.APIEngineLabel {
			t.Fatalf("%s add: %+v %v", role, b, err)
		}
		for _, key := range []string{cli, api} {
			if _, err := s.UpdateBot(b.ID, store.BotPatch{Engine: &key}); err != nil {
				t.Fatal(err)
			}
		}
		saved, err := s.Bot(b.ID)
		if err != nil || saved.EngineKey != api || saved.Engine != engine.APIEngineLabel {
			t.Fatalf("%s edit: %+v %v", role, saved, err)
		}
	}
}
