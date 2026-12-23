package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func captureServer(t *testing.T, reply string, got *map[string]any) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(got)
		fmt.Fprint(w, reply)
	}))
	t.Cleanup(srv.Close)
	return srv
}

const anthropicOK = `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`
const openaiOK = `{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}`

func effortOf(body map[string]any) any {
	oc, _ := body["output_config"].(map[string]any)
	return oc["effort"]
}

// A model that cannot turn thinking off (Opus 5.5) runs at its lowest effort rather than its default.
func TestAnthropicOffOnAlwaysThinkingModelUsesLowestEffort(t *testing.T) {
	var got map[string]any
	a := &Anthropic{BaseURL: captureServer(t, anthropicOK, &got).URL, Model: "claude-opus-5-5"}
	if _, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true}); err != nil {
		t.Fatal(err)
	}
	if _, has := got["thinking"]; has {
		t.Fatalf("thinking must not be sent to a model that refuses disabled: %v", got["thinking"])
	}
	if effortOf(got) != "low" {
		t.Fatalf("effort = %v, want low", got["output_config"])
	}
	if n, _ := got["max_tokens"].(float64); n != 16384 {
		t.Fatalf("max_tokens = %v, want 16384", got["max_tokens"])
	}
}

func TestAnthropicOffOnHaiku45Disables(t *testing.T) {
	var got map[string]any
	a := &Anthropic{BaseURL: captureServer(t, anthropicOK, &got).URL, Model: "claude-haiku-4-5", Effort: EffortOff}
	if _, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true}); err != nil {
		t.Fatal(err)
	}
	if th, _ := got["thinking"].(map[string]any); th["type"] != "disabled" {
		t.Fatalf("thinking = %v, want disabled", got["thinking"])
	}
}

func TestAnthropicEffortLevel(t *testing.T) {
	var got map[string]any
	a := &Anthropic{BaseURL: captureServer(t, anthropicOK, &got).URL, Model: "claude-sonnet-4-6", Effort: "high"}
	if _, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true}); err != nil {
		t.Fatal(err)
	}
	if th, _ := got["thinking"].(map[string]any); th["type"] != "adaptive" {
		t.Fatalf("thinking = %v, want adaptive", got["thinking"])
	}
	if effortOf(got) != "high" {
		t.Fatalf("effort = %v, want high", got["output_config"])
	}
	if n, _ := got["max_tokens"].(float64); n == 16384 {
		t.Fatal("a chosen effort must not be capped at the no-thinking limit")
	}
}

// A server that refuses the effort parameter still answers: the parameter is dropped and remembered.
func TestAnthropicEffortRefusedIsDropped(t *testing.T) {
	var sent []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		sent = append(sent, b)
		if _, has := b["output_config"]; has {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":{"message":"effort: Extra inputs are not permitted"}}`)
			return
		}
		fmt.Fprint(w, anthropicOK)
	}))
	defer srv.Close()
	a := &Anthropic{BaseURL: srv.URL, Model: "proxy-model-x", Effort: "medium"}
	res, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}})
	if err != nil || res.Message.Content != "ok" {
		t.Fatalf("chat: %v %+v", err, res)
	}
	if len(sent) != 2 {
		t.Fatalf("calls = %d, want 2", len(sent))
	}
	if th, _ := sent[1]["thinking"].(map[string]any); th["type"] != "adaptive" {
		t.Fatalf("retry should keep adaptive thinking: %v", sent[1]["thinking"])
	}
}

func TestOpenAIEffort(t *testing.T) {
	cases := []struct{ model, effort, want string }{
		{"gpt-5.2", EffortOff, "none"},
		{"gpt-5", EffortOff, "minimal"},
		{"gemini-4-neon", "", "low"},
		{"gpt-5.2", "high", "high"},
	}
	for _, c := range cases {
		var got map[string]any
		o := &OpenAI{BaseURL: captureServer(t, openaiOK, &got).URL, Model: c.model, Effort: c.effort}
		if _, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true}); err != nil {
			t.Fatal(err)
		}
		if got["reasoning_effort"] != c.want {
			t.Errorf("%s/%q: reasoning_effort = %v, want %s", c.model, c.effort, got["reasoning_effort"], c.want)
		}
	}
	var got map[string]any
	o := &OpenAI{BaseURL: captureServer(t, openaiOK, &got).URL, Model: "deepseek-v4-pro"}
	if _, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, DisableThinking: true}); err != nil {
		t.Fatal(err)
	}
	if th, _ := got["thinking"].(map[string]any); th["type"] != "disabled" || got["reasoning_effort"] != nil {
		t.Fatalf("deepseek off: thinking=%v reasoning_effort=%v", got["thinking"], got["reasoning_effort"])
	}
}

func TestOpenAIMiniMaxOff(t *testing.T) {
	for model, want := range map[string]string{"MiniMax-M3": "thinking", "MiniMax-M4": "reasoning_effort"} {
		var got map[string]any
		o := &OpenAI{BaseURL: captureServer(t, openaiOK, &got).URL, Model: model}
		if _, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, DisableThinking: true}); err != nil {
			t.Fatal(err)
		}
		if _, ok := got[want]; !ok {
			t.Errorf("%s off should send %s: %v", model, want, got)
		}
	}
}
