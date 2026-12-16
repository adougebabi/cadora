package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The OpenAI-shaped history PM keeps becomes a valid Messages API request: system prompt on top, a later system
// note in the user's turn, tool calls and results as blocks, same-role turns merged, images as base64 blocks.
func TestAnthropicMessages(t *testing.T) {
	system, msgs := anthropicMessages([]Message{
		{Role: "system", Content: "你是 PM"},
		{Role: "system", Content: "项目状态"},
		{Role: "user", Content: "看图", Images: []string{"data:image/png;base64,AAAA"}},
		{Role: "assistant", Content: "我查一下", ToolCalls: []ToolCall{{ID: "t1", Type: "function", Function: FunctionCall{Name: "list_tasks", Arguments: `{"state":"open"}`}}, {ID: "t2", Function: FunctionCall{Name: "get_task", Arguments: "oops"}}}},
		{Role: "tool", ToolCallID: "t1", Content: "[]"},
		{Role: "tool", ToolCallID: "t2", Content: ""},
		{Role: "system", Content: "步数到了"},
	})
	if system != "你是 PM\n\n项目状态" {
		t.Fatalf("system = %q", system)
	}
	raw, _ := json.Marshal(msgs)
	got := string(raw)
	for _, want := range []string{
		`{"content":[{"source":{"data":"AAAA","media_type":"image/png","type":"base64"},"type":"image"},{"text":"看图","type":"text"}],"role":"user"}`,
		`{"id":"t1","input":{"state":"open"},"name":"list_tasks","type":"tool_use"}`,
		`{"id":"t2","input":{},"name":"get_task","type":"tool_use"}`,
		`{"content":"[]","tool_use_id":"t1","type":"tool_result"},{"content":"(空)","tool_use_id":"t2","type":"tool_result"},{"text":"[系统] 步数到了","type":"text"}`,
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %s in\n%s", want, got)
		}
	}
	if len(msgs) != 3 || msgs[0]["role"] != "user" || msgs[1]["role"] != "assistant" || msgs[2]["role"] != "user" {
		t.Fatalf("turns = %s", got)
	}
}

// Streaming: text reaches OnDelta as it comes, tool input is assembled from its pieces, the stop reason and
// usage come back in OpenAI's words; NoToolCalls sends tool_choice none.
func TestAnthropicStreamToolCalls(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&body)
		if r.Header.Get("x-api-key") != "k" || r.Header.Get("anthropic-version") == "" || r.URL.Path != "/v1/messages" {
			http.Error(w, "bad", 401)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, ev := range []string{
			`{"type":"message_start","message":{"model":"claude-x","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":1}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"先"}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"查查"}}`,
			`{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu1","name":"list_tasks","input":{}}}`,
			`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"sta"}}`,
			`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"te\":\"open\"}"}}`,
			`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}`,
			`{"type":"message_stop"}`,
		} {
			fmt.Fprintf(w, "event: x\ndata: %s\n\n", ev)
		}
	}))
	defer srv.Close()
	a := &Anthropic{BaseURL: srv.URL, Key: "k", Model: "claude-x"}
	var streamed strings.Builder
	res, err := a.Chat(context.Background(), Request{
		Messages:    []Message{{Role: "system", Content: "s"}, {Role: "user", Content: "hi"}},
		Tools:       []Tool{{Type: "function", Function: ToolFunction{Name: "list_tasks", Description: "d", Parameters: map[string]any{"type": "object"}}}},
		NoToolCalls: true,
		OnDelta:     func(s string) { streamed.WriteString(s) },
	})
	if err != nil {
		t.Fatal(err)
	}
	if streamed.String() != "先查查" || res.Message.Content != "先查查" {
		t.Fatalf("text = %q / %q", streamed.String(), res.Message.Content)
	}
	if len(res.Message.ToolCalls) != 1 || res.Message.ToolCalls[0].ID != "tu1" || res.Message.ToolCalls[0].Function.Arguments != `{"state":"open"}` {
		t.Fatalf("tool calls = %+v", res.Message.ToolCalls)
	}
	if res.FinishReason != "tool_calls" || res.Unconfirmed {
		t.Fatalf("finish = %q unconfirmed=%v", res.FinishReason, res.Unconfirmed)
	}
	if res.Usage.PromptTokens != 100 || res.Usage.PromptTokensDetails.CachedTokens != 90 || res.Usage.CompletionTokens != 20 {
		t.Fatalf("usage = %+v", res.Usage)
	}
	if body["system"] != "s" || body["stream"] != true || body["tool_choice"].(map[string]any)["type"] != "none" {
		t.Fatalf("request = %v", body)
	}
	if tools := body["tools"].([]any); tools[0].(map[string]any)["input_schema"] == nil {
		t.Fatalf("tools = %v", tools)
	}
}

// An error status is an HTTPError (PM explains 429 and 401 the same way for both protocols).
func TestAnthropicHTTPError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"type":"error","error":{"type":"rate_limit_error"}}`, 429)
	}))
	defer srv.Close()
	_, err := (&Anthropic{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}})
	he, ok := err.(*HTTPError)
	if !ok || he.Status != 429 {
		t.Fatalf("err = %v", err)
	}
}

// Fallback answers on the backup when the primary is out of quota, and prices the answer at the backup's rate;
// a primary that already streamed text is not repeated; a request the model refused is not retried.
func TestFallback(t *testing.T) {
	status := 429
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "quota", status)
	}))
	defer primary.Close()
	backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"model":"b","choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"backup"}}],"usage":{"prompt_tokens":1000000,"completion_tokens":0}}`))
	}))
	defer backup.Close()
	f := &Fallback{Primary: &OpenAI{BaseURL: primary.URL, Key: "k", Model: "a", PriceIn: 1}, Backup: &OpenAI{BaseURL: backup.URL, Key: "k", Model: "b", PriceIn: 7}}
	res, err := f.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}})
	if err != nil || res.Message.Content != "backup" {
		t.Fatalf("fallback = %v %v", res, err)
	}
	if c := CostOf(f, res); c != 7 {
		t.Fatalf("cost = %v, want the backup's 7", c)
	}
	status = 400
	if _, err := f.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}}); err == nil {
		t.Fatal("a refused request went to the backup")
	}
	// The setup error of an unusable primary is switchable too.
	g := &Fallback{Primary: Unavailable{Label: "x", Reason: "off"}, Backup: f.Backup}
	if res, err := g.Chat(context.Background(), Request{}); err != nil || res.Message.Content != "backup" {
		t.Fatalf("unavailable primary = %v %v", res, err)
	}
}
