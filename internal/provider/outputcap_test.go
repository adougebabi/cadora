package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestLowerCap(t *testing.T) {
	for _, tc := range []struct {
		body      string
		field     string
		want      int
		wantField string
		remember  bool
		ok        bool
	}{
		{`{"error":{"message":"max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-opus-4-20250514"}}`, "max_tokens", 32000, "max_tokens", true, true},
		{`{"error":{"message":"Invalid max_tokens value, the valid range of max_tokens is [1, 8192]"}}`, "max_tokens", 8192, "max_tokens", true, true},
		{`{"error":{"message":"max_tokens is too large: 64000. This model supports at most 16384 completion tokens, whereas you provided 64000."}}`, "max_tokens", 16384, "max_tokens", true, true},
		{`{"error":{"message":"Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."}}`, "max_tokens", 64000, "max_completion_tokens", true, true},
		{`{"error":{"message":"input length and max_tokens exceed context limit: 170000 + 64000 > 200000, decrease input length or max_tokens and try again"}}`, "max_tokens", 29000, "max_tokens", false, true},
		{`{"error":{"message":"max_tokens too large"}}`, "max_tokens", 32000, "max_tokens", true, true},
		{`{"error":{"message":"messages: roles must alternate"}}`, "max_tokens", 64000, "max_tokens", false, false},
	} {
		next, remember, ok := lowerCap(&HTTPError{Status: 400, Body: tc.body}, outputCap{N: 64000, Field: tc.field})
		if ok != tc.ok || remember != tc.remember || (ok && (next.N != tc.want || next.Field != tc.wantField)) {
			t.Errorf("%s: got %+v remember=%v ok=%v", tc.body, next, remember, ok)
		}
	}
	if _, _, ok := lowerCap(&HTTPError{Status: 500, Body: "max_tokens"}, outputCap{N: 64000, Field: "max_tokens"}); ok {
		t.Error("a server error is not about the cap")
	}
}

// A refused cap is lowered and retried, and the accepted value is used from then on.
func TestOutputCapFallsBackAndIsRemembered(t *testing.T) {
	var sent []float64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		n, _ := b["max_tokens"].(float64)
		sent = append(sent, n)
		if n > 8192 {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":{"message":"Invalid max_tokens value, the valid range of max_tokens is [1, 8192]"}}`)
			return
		}
		fmt.Fprint(w, `{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}`)
	}))
	defer srv.Close()
	o := &OpenAI{BaseURL: srv.URL, Model: "some-new-model"}
	for i := 0; i < 2; i++ {
		res, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}})
		if err != nil || res.Message.Content != "ok" {
			t.Fatalf("chat: %v %+v", err, res)
		}
	}
	if fmt.Sprint(sent) != "[32768 8192 8192]" {
		t.Fatalf("caps sent %v", sent)
	}
}

func TestAnthropicSendsModelOutputCap(t *testing.T) {
	var got float64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		got, _ = b["max_tokens"].(float64)
		fmt.Fprint(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`)
	}))
	defer srv.Close()
	a := &Anthropic{BaseURL: srv.URL, Model: "claude-opus-5-5"}
	if _, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}}); err != nil {
		t.Fatal(err)
	}
	if got != 128000 {
		t.Fatalf("max_tokens %v", got)
	}
}

// A stream that keeps sending is never cut by a fixed timeout; one that goes quiet is cut by the watchdog.
func TestIdleWatchdog(t *testing.T) {
	ctx, wrap, stop := watch(context.Background(), 300*time.Millisecond)
	defer stop()
	pr, pw := io.Pipe()
	body := wrap(pr)
	go func() {
		for i := 0; i < 6; i++ {
			time.Sleep(20 * time.Millisecond)
			pw.Write([]byte("x"))
		}
	}()
	buf := make([]byte, 1)
	for i := 0; i < 6; i++ {
		if _, err := body.Read(buf); err != nil {
			t.Fatal(err)
		}
	}
	if ctx.Err() != nil {
		t.Fatal("cut while data was still arriving")
	}
	select {
	case <-ctx.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("quiet stream was not cut")
	}
}

func TestDisableThinkingAndMaxTokensCap(t *testing.T) {
	var sent []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		sent = append(sent, b)
		if _, has := b["thinking"]; has && len(sent) == 1 {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":{"message":"Extra inputs are not permitted: thinking"}}`)
			return
		}
		fmt.Fprint(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`)
	}))
	defer srv.Close()

	a := &Anthropic{BaseURL: srv.URL, Model: "MiniMax-M2.5"}
	req := Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true}
	for i := 0; i < 2; i++ {
		res, err := a.Chat(context.Background(), req)
		if err != nil || res.Message.Content != "ok" {
			t.Fatalf("chat %d: %v %+v", i, err, res)
		}
	}
	if len(sent) != 3 {
		t.Fatalf("expected 3 HTTP calls (initial + retry + remembered), got %d", len(sent))
	}
	if got, _ := sent[0]["max_tokens"].(float64); got != 16384 {
		t.Fatalf("max_tokens = %v, want 16384", got)
	}
	th, _ := sent[0]["thinking"].(map[string]any)
	if th["type"] != "disabled" {
		t.Fatalf("first call thinking = %v, want disabled", sent[0]["thinking"])
	}
	if _, has := sent[1]["thinking"]; has {
		t.Fatalf("retry should omit thinking: %v", sent[1]["thinking"])
	}
	if _, has := sent[2]["thinking"]; has {
		t.Fatalf("subsequent call should remember refusal and omit thinking: %v", sent[2]["thinking"])
	}
}

func TestOpenAIDeepSeekDisableThinking(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		fmt.Fprint(w, `{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}`)
	}))
	defer srv.Close()

	o := &OpenAI{BaseURL: srv.URL, Model: "deepseek-reasoner"}
	res, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true})
	if err != nil || res.Message.Content != "ok" {
		t.Fatalf("chat: %v %+v", err, res)
	}
	if n, _ := got["max_tokens"].(float64); n != 16384 {
		t.Fatalf("max_tokens = %v, want 16384", n)
	}
	th, _ := got["thinking"].(map[string]any)
	if th["type"] != "disabled" {
		t.Fatalf("thinking = %v, want disabled", got["thinking"])
	}
}

func TestThinkingOptInPreservesThinkingAndCap(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		fmt.Fprint(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`)
	}))
	defer srv.Close()

	a := &Anthropic{BaseURL: srv.URL, Model: "claude-opus-5-5", Thinking: true}
	res, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, MaxTokens: 16384, DisableThinking: true})
	if err != nil || res.Message.Content != "ok" {
		t.Fatalf("chat: %v %+v", err, res)
	}
	if _, has := got["thinking"]; has {
		t.Fatalf("Thinking=true should not inject disabled thinking: %v", got["thinking"])
	}
	if n, _ := got["max_tokens"].(float64); n != 128000 {
		t.Fatalf("max_tokens = %v, want 128000", got["max_tokens"])
	}
}
