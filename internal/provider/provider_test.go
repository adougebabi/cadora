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
