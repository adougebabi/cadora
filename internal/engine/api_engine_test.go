package engine

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
)

// The API engine is the fourth built-in engine: listed with the three CLI engines, registered, and reserved.
func TestAPIEngineIsBuiltin(t *testing.T) {
	if strings.Join(ListedBuiltins, ",") != "claude,codex,antigravity,api" {
		t.Fatalf("listed built-ins %v", ListedBuiltins)
	}
	e, ok := Get(APIEngineKey)
	if !ok || e.Info().Label != APIEngineLabel || !e.Available() || !Builtin(APIEngineKey) {
		t.Fatalf("registry %v %+v", ok, e)
	}
	if APICapable(APIEngineKey) || Resumable(APIEngineKey) {
		t.Fatal("the API engine is not a CLI engine's API mode and has no CLI session")
	}
}

// It runs with its own settings only (no defaults, no environment key), and the key never shows in the
// events or the result, even when the API echoes it back.
func TestAPIEngineRunKeepsKeyOut(t *testing.T) {
	const key = "sk-ant-api-engine-secret-123456"
	t.Setenv("ANTHROPIC_API_KEY", key)
	var reqs []map[string]any
	var mu sync.Mutex
	srv := fakeAnthropic(t, key, &reqs, &mu)
	defer srv.Close()

	// Incomplete settings: no run, a clear reason, the environment key is not used.
	res, err := API{Engine: APIEngineKey, Conf: APIConfig{BaseURL: srv.URL, Key: key}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p"}, make(chan Event, 100))
	if err != nil || res.OK || !strings.Contains(res.Summary, "API 引擎还没配置完整") || len(reqs) != 0 {
		t.Fatalf("incomplete: %+v %v reqs=%d", res, err, len(reqs))
	}

	events := make(chan Event, 200)
	res, err = API{Engine: APIEngineKey, Conf: APIConfig{Protocol: "anthropic", BaseURL: srv.URL + "/", Key: key, Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "写 hello.txt"}, events)
	close(events)
	if err != nil || !res.OK {
		t.Fatalf("run %+v %v", res, err)
	}
	var log []string
	for e := range events {
		log = append(log, e.Text)
	}
	raw, _ := json.Marshal(res)
	if strings.Contains(strings.Join(log, "\n"), key) || strings.Contains(string(raw), key) {
		t.Fatal("key in events or result")
	}
	if !strings.Contains(log[0], "API 引擎") {
		t.Fatalf("first log line %q", log[0])
	}

	// A wrong key: the API echoes it in its error; the run stops as the API engine's auth limit, redacted.
	events = make(chan Event, 50)
	const wrong = "sk-wrong-key-echoed-back-987654"
	res, _ = API{Engine: APIEngineKey, Conf: APIConfig{Protocol: "anthropic", BaseURL: srv.URL, Key: wrong, Model: "claude-opus-5-5"}}.Run(context.Background(), Invocation{Dir: t.TempDir(), Prompt: "p"}, events)
	close(events)
	log = nil
	for e := range events {
		log = append(log, e.Text)
	}
	raw, _ = json.Marshal(res)
	if !res.QuotaHit || res.Quota == nil || res.Quota.Source != "api_auth" {
		t.Fatalf("auth stop %+v", res)
	}
	if strings.Contains(string(raw), wrong) || strings.Contains(strings.Join(log, "\n"), wrong) {
		t.Fatalf("echoed key kept: %s / %v", raw, log)
	}
}

func TestNormalizeProtocol(t *testing.T) {
	for in, want := range map[string]string{"": "anthropic", "Anthropic": "anthropic", "openai": "openai", "OpenAI-compatible": "openai", "gemini": ""} {
		if got := NormalizeProtocol(in); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
}
