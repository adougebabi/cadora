package provider

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOpenAIClientSendsToolsAndParsesToolCalls(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer k" {
			http.Error(w, "bad", 400)
			return
		}
		json.NewDecoder(r.Body).Decode(&got)
		w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"list_tasks","arguments":"{}"}}]}}],"usage":{"prompt_tokens":10,"completion_tokens":3}}`))
	}))
	defer srv.Close()
	o := &OpenAI{BaseURL: srv.URL + "/v1/", Key: "k", Model: "m"}
	res, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, Tools: []Tool{{Type: "function", Function: ToolFunction{Name: "list_tasks"}}}})
	if err != nil {
		t.Fatal(err)
	}
	if got["model"] != "m" || got["tool_choice"] != "auto" || len(got["tools"].([]any)) != 1 {
		t.Fatalf("request = %v", got)
	}
	if len(res.Message.ToolCalls) != 1 || res.Message.ToolCalls[0].Function.Name != "list_tasks" || res.Usage.PromptTokens != 10 {
		t.Fatalf("response = %+v", res)
	}
}

func TestOpenAIClientReportsStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, `{"error":"quota"}`, 429) }))
	defer srv.Close()
	_, err := (&OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), Request{})
	he, ok := err.(*HTTPError)
	if !ok || he.Status != 429 || !strings.Contains(he.Error(), "quota") {
		t.Fatalf("err = %v", err)
	}
}

func TestMockSpeaksTheProtocol(t *testing.T) {
	m := Mock{}
	res, _ := m.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "签到页头像不显示"}}})
	if len(res.Message.ToolCalls) != 1 || res.Message.ToolCalls[0].Function.Name != "list_tasks" {
		t.Fatalf("first step = %+v", res)
	}
	res, _ = m.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "签到页头像不显示"}, {Role: "tool", Name: "list_tasks", Content: "[]"}}})
	var args struct {
		Tasks []struct {
			Title    string
			Criteria []string
		}
	}
	json.Unmarshal([]byte(res.Message.ToolCalls[0].Function.Arguments), &args)
	if res.Message.ToolCalls[0].Function.Name != "create_tasks" || len(args.Tasks[0].Criteria) != 2 {
		t.Fatalf("second step = %+v", res)
	}
}

func TestMockPriorityAndMoveTask(t *testing.T) {
	m := Mock{}
	// High-priority request passes priority="high".
	res, _ := m.Chat(context.Background(), Request{Messages: []Message{
		{Role: "user", Content: "紧急修复登录报错"},
		{Role: "tool", Name: "list_tasks", Content: "[]"},
	}})
	var createArgs struct {
		Tasks []struct {
			Priority string
		}
	}
	json.Unmarshal([]byte(res.Message.ToolCalls[0].Function.Arguments), &createArgs)
	if res.Message.ToolCalls[0].Function.Name != "create_tasks" || len(createArgs.Tasks) != 1 || createArgs.Tasks[0].Priority != "high" {
		t.Fatalf("high-priority call = %+v", res)
	}

	// Move request calls move_task with position=1 and formats the returned queue order.
	res, _ = m.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "把 T-5 提前"}}})
	if len(res.Message.ToolCalls) != 1 || res.Message.ToolCalls[0].Function.Name != "move_task" {
		t.Fatalf("move call = %+v", res)
	}
	var moveArgs struct {
		ID       string
		Position int
	}
	json.Unmarshal([]byte(res.Message.ToolCalls[0].Function.Arguments), &moveArgs)
	if moveArgs.ID != "T-5" || moveArgs.Position != 1 {
		t.Fatalf("move args = %+v", moveArgs)
	}
	res, _ = m.Chat(context.Background(), Request{Messages: []Message{
		{Role: "user", Content: "把 T-5 提前"},
		{Role: "tool", Name: "move_task", Content: `{"queue":["T-5","T-1","T-2"],"position":1}`},
	}})
	if !strings.Contains(res.Message.Content, "T-5 → T-1 → T-2") {
		t.Fatalf("move reply = %q", res.Message.Content)
	}
}

func TestCostForModelPricingAndCache(t *testing.T) {
	// No manual price configured -> falls back to built-in pricing table with cache-read discount.
	p := &OpenAI{Model: "deepseek-v4.1-flash"}
	u := Usage{PromptTokens: 1_000_000, CompletionTokens: 500_000}
	u.PromptTokensDetails.CachedTokens = 900_000
	got := CostForModel(p, "deepseek-v4.1-flash", u)
	// 0.1*0.30 + 0.9*0.006 + 0.5*1.20 = 0.6354
	if got < 0.6353 || got > 0.6355 {
		t.Fatalf("fallback cost = %v, want 0.6354", got)
	}

	// Explicit price overrides input/output; cached tokens use table rate when model matches (no double-charging).
	p2 := &OpenAI{Model: "deepseek-v4.1-flash", PriceIn: 1.0, PriceOut: 2.0}
	got2 := CostForModel(p2, "deepseek-v4.1-flash", u)
	// 0.1*1.0 + 0.9*0.006 + 0.5*2.0 = 1.1054
	if got2 < 1.1053 || got2 > 1.1055 {
		t.Fatalf("override cost = %v, want 1.1054", got2)
	}
}

func TestOpenAIClientStreamsTextAndAssemblesToolCalls(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		w.Header().Set("Content-Type", "text/event-stream")
		for _, line := range []string{
			`{"model":"m-1","choices":[{"delta":{"role":"assistant","content":"先查"}}]}`,
			`{"choices":[{"delta":{"content":"一下。"}}]}`,
			`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"list_","arguments":"{\"a\""}}]}}]}`,
			`{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"tasks","arguments":":1}"}}]}}]}`,
			`{"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}`,
			`[DONE]`,
		} {
			w.Write([]byte("data: " + line + "\n\n"))
		}
	}))
	defer srv.Close()
	var pieces []string
	res, err := (&OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), Request{OnDelta: func(s string) { pieces = append(pieces, s) }})
	if err != nil {
		t.Fatal(err)
	}
	if got["stream"] != true {
		t.Fatalf("request = %v", got)
	}
	if strings.Join(pieces, "|") != "先查|一下。" || res.Message.Content != "先查一下。" || res.Model != "m-1" || res.Usage.PromptTokens != 7 {
		t.Fatalf("pieces = %q, response = %+v", pieces, res)
	}
	if tc := res.Message.ToolCalls; len(tc) != 1 || tc[0].ID != "c1" || tc[0].Function.Name != "list_tasks" || tc[0].Function.Arguments != `{"a":1}` {
		t.Fatalf("tool calls = %+v", tc)
	}
}

func TestOpenAIClientFallsBackWhenStreamingRefused(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		json.NewDecoder(r.Body).Decode(&req)
		calls++
		if req["stream"] == true {
			http.Error(w, `{"error":"stream_options not supported"}`, 400)
			return
		}
		w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"好的"}}]}`))
	}))
	defer srv.Close()
	res, err := (&OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), Request{OnDelta: func(string) {}})
	if err != nil || res.Message.Content != "好的" || calls != 2 {
		t.Fatalf("res = %+v, err = %v, calls = %d", res, err, calls)
	}
}

func TestMockStreamsWholeReply(t *testing.T) {
	var b strings.Builder
	res, err := Mock{}.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "现在进度怎么样？"}, {Role: "tool", Name: "list_tasks", Content: "[]"}}, OnDelta: func(s string) { b.WriteString(s) }})
	if err != nil || res.Message.Content == "" || b.String() != res.Message.Content {
		t.Fatalf("streamed %q, reply %q, err %v", b.String(), res.Message.Content, err)
	}
}

// DeepSeek's thinking mode streams reasoning_content apart from the reply; it is kept (not shown) and sent
// back with the assistant message.
func TestOpenAIClientKeepsAndReturnsReasoning(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		w.Header().Set("Content-Type", "text/event-stream")
		for _, line := range []string{
			`{"choices":[{"delta":{"role":"assistant","reasoning_content":"想一"}}]}`,
			`{"choices":[{"delta":{"reasoning_content":"想。"}}]}`,
			`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"list_tasks","arguments":"{}"}}]}}]}`,
			`[DONE]`,
		} {
			w.Write([]byte("data: " + line + "\n\n"))
		}
	}))
	defer srv.Close()
	o := &OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}
	var pieces []string
	res, err := o.Chat(context.Background(), Request{OnDelta: func(s string) { pieces = append(pieces, s) }})
	if err != nil {
		t.Fatal(err)
	}
	if res.Message.ReasoningContent != "想一想。" || len(pieces) != 0 {
		t.Fatalf("reasoning = %q, shown = %q", res.Message.ReasoningContent, pieces)
	}
	if _, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}, res.Message}, OnDelta: func(string) {}}); err != nil {
		t.Fatal(err)
	}
	msgs := got["messages"].([]any)
	if a := msgs[1].(map[string]any); a["reasoning_content"] != "想一想。" {
		t.Fatalf("assistant message sent = %v", a)
	}
	if _, has := msgs[0].(map[string]any)["reasoning_content"]; has {
		t.Fatalf("user message carries reasoning_content: %v", msgs[0])
	}
}
