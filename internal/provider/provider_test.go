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
