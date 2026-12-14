package provider

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// DeepSeek reports cache reads as prompt_cache_hit_tokens; OpenAI as prompt_tokens_details.cached_tokens.
// Both end up in PromptTokensDetails.CachedTokens, one-piece and streamed.
func TestCachedTokensFromEitherField(t *testing.T) {
	cases := map[string]string{
		"openai":   `{"prompt_tokens":100,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":80}}`,
		"deepseek": `{"prompt_tokens":100,"completion_tokens":5,"prompt_cache_hit_tokens":80,"prompt_cache_miss_tokens":20}`,
	}
	for name, usage := range cases {
		for _, stream := range []bool{false, true} {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if stream {
					w.Header().Set("Content-Type", "text/event-stream")
					w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"好\"},\"finish_reason\":\"stop\"}]}\n\n"))
					w.Write([]byte("data: {\"choices\":[],\"usage\":" + usage + "}\n\ndata: [DONE]\n\n"))
					return
				}
				w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"好"}}],"usage":` + usage + `}`))
			}))
			req := Request{Messages: []Message{{Role: "user", Content: "hi"}}}
			if stream {
				req.OnDelta = func(string) {}
			}
			res, err := (&OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), req)
			srv.Close()
			if err != nil {
				t.Fatalf("%s stream=%v: %v", name, stream, err)
			}
			if res.Usage.PromptTokens != 100 || res.Usage.PromptTokensDetails.CachedTokens != 80 {
				t.Fatalf("%s stream=%v: usage = %+v", name, stream, res.Usage)
			}
		}
	}
}

// The last round keeps the tools in the request (same prefix, same cache) and only forbids calling them.
func TestNoToolCallsKeepsTools(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"好"}}]}`))
	}))
	defer srv.Close()
	_, err := (&OpenAI{BaseURL: srv.URL, Key: "k", Model: "m"}).Chat(context.Background(), Request{
		Messages: []Message{{Role: "user", Content: "hi"}}, NoToolCalls: true,
		Tools: []Tool{{Type: "function", Function: ToolFunction{Name: "list_tasks"}}}})
	if err != nil {
		t.Fatal(err)
	}
	if got["tool_choice"] != "none" || len(got["tools"].([]any)) != 1 {
		t.Fatalf("request = %v", got)
	}
}
