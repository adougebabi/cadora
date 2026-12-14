package api_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/pm"
	"cadora/internal/provider"
)

func TestThinkingHistoryAndRetry(t *testing.T) {
	c := queueClient(t)
	var requests [][]provider.Message
	model := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Messages []provider.Message }
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Error(err)
		}
		requests = append(requests, in.Messages)
		switch len(requests) {
		case 1:
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintln(w, `data: {"choices":[{"delta":{"reasoning_content":"private-"}}]}`)
			fmt.Fprintln(w, `data: {"choices":[{"delta":{"reasoning_content":"tool","tool_calls":[{"index":0,"id":"one","function":{"name":"list_tasks","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`)
		case 2:
			fmt.Fprint(w, `{"choices":[{"message":{"content":"查完了","reasoning_content":"private-answer"},"finish_reason":"stop"}]}`)
		case 3, 4: // stream and compatibility fallback
			http.Error(w, `{"error":"invalid_request_error","reasoning_content":"private-answer"}`, 400)
		default:
			fmt.Fprint(w, `{"choices":[{"message":{"content":"重试成功"},"finish_reason":"stop"}]}`)
		}
	})
	agent := pm.New(c.store, &provider.OpenAI{BaseURL: "http://model", Model: "deepseek-flash", HTTP: &http.Client{Transport: handlerTransport{model}}})
	c.http.Transport = handlerTransport{(&api.Server{Store: c.store, Events: events.New(), OnUserMessage: agent.Handle}).Handler(nil)}
	const path = "/api/v1/conversations/group:demo/messages"
	send := func(text string) string {
		code, m, _ := c.do("POST", path, fmt.Sprintf(`{"text":%q}`, text))
		if code != 200 {
			t.Fatalf("send %d %v", code, m)
		}
		agent.Wait()
		return m["id"].(string)
	}
	send("列出任务")
	id := send("继续检查")
	if len(requests) != 4 {
		t.Fatalf("requests %d", len(requests))
	}
	after := requests[1]
	call, tool := after[len(after)-2], after[len(after)-1]
	if call.Role != "assistant" || len(call.ToolCalls) != 1 || call.ReasoningContent == nil || *call.ReasoningContent != "private-tool" || tool.ToolCallID != "one" {
		t.Fatal("missing tool history")
	}
	found := false
	for _, m := range requests[2] {
		if m.Role == "assistant" && m.Content == "查完了" && m.ReasoningContent != nil && *m.ReasoningContent == "private-answer" {
			found = true
		}
	}
	if !found {
		t.Fatal("missing previous answer reasoning")
	}
	_, _, page := c.do("GET", path, "")
	raw, _ := json.Marshal(page)
	if strings.Contains(string(raw), "private-") {
		t.Fatal("reasoning leaked into chat")
	}
	failed := page[len(page)-1].(map[string]any)
	if failed["retryOf"] != id || failed["replyStatus"] != "error" {
		t.Fatal(failed)
	}
	if _, err := c.store.PostUserMessage("group:demo", "另一件事", ""); err != nil {
		t.Fatal(err)
	}
	retry := path + "/" + failed["id"].(string) + "/retry"
	if code, _, _ := c.do("POST", strings.Replace(retry, "group:", "pm:", 1), "{}"); code != 409 {
		t.Fatal(code)
	}
	if code, m, _ := c.do("POST", retry, "{}"); code != 200 || m["messageId"] != id {
		t.Fatal(code, m)
	}
	agent.Wait()
	if code, _, _ := c.do("POST", retry, "{}"); code != 409 {
		t.Fatal(code)
	}
	if len(requests) != 5 {
		t.Fatal(len(requests))
	}
	last := requests[4]
	count := 0
	for _, m := range last {
		if m.Content == "继续检查" {
			count++
		}
	}
	if count != 1 || last[len(last)-1].Content != "继续检查" {
		t.Fatal("wrong retry input")
	}
	_, _, page = c.do("GET", path, "")
	count = 0
	for _, item := range page {
		m := item.(map[string]any)
		if m["author"] == "user" && m["text"] == "继续检查" {
			count++
		}
		if m["retryOf"] != nil {
			t.Fatal("stale retry")
		}
	}
	if count != 1 || page[len(page)-1].(map[string]any)["text"] != "重试成功" {
		t.Fatal("wrong chat after retry")
	}
}
