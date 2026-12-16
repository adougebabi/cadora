package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	"cadora/internal/pm"
	"cadora/internal/provider"
)

// An answer cut off by the output limit is continued, and the person gets one whole reply without a notice.
// A tool call cut off mid-arguments is not run; the model is asked to split it up.
func TestPMContinuesAfterOutputLimit(t *testing.T) {
	for _, tc := range []struct {
		name   string
		rounds []string // SSE data lines per request
		want   string
		check  func(t *testing.T, bodies []map[string]any)
	}{
		{
			name: "text",
			rounds: []string{
				`{"choices":[{"delta":{"content":"第一段写到一半"},"finish_reason":"length"}]}`,
				`{"choices":[{"delta":{"content":"，第二段写完了。"},"finish_reason":"stop"}]}`,
			},
			want: "第一段写到一半，第二段写完了。",
			check: func(t *testing.T, bodies []map[string]any) {
				msgs := bodies[1]["messages"].([]any)
				prev := msgs[len(msgs)-2].(map[string]any)
				last := msgs[len(msgs)-1].(map[string]any)
				if prev["role"] != "assistant" || prev["content"] != "第一段写到一半" || last["role"] != "system" {
					t.Fatalf("continue request ends with %v, %v", prev, last)
				}
			},
		},
		{
			name: "tool",
			rounds: []string{
				`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"create_tasks","arguments":"{\"tasks\":[{\"title\":\"半"}}]},"finish_reason":"length"}]}`,
				`{"choices":[{"delta":{"content":"我分开来建。"},"finish_reason":"stop"}]}`,
			},
			want: "我分开来建。",
			check: func(t *testing.T, bodies []map[string]any) {
				for _, m := range bodies[1]["messages"].([]any) {
					if mm := m.(map[string]any); mm["role"] == "tool" || mm["tool_calls"] != nil {
						t.Fatalf("cut-off tool call was kept: %v", mm)
					}
				}
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := queueClient(t)
			var mu sync.Mutex
			var bodies []map[string]any
			model := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				var b map[string]any
				_ = json.Unmarshal(raw, &b)
				mu.Lock()
				n := len(bodies)
				bodies = append(bodies, b)
				mu.Unlock()
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", tc.rounds[min(n, len(tc.rounds)-1)])
			})
			a := pm.New(c.store, &provider.OpenAI{BaseURL: "http://model", HTTP: &http.Client{Transport: handlerTransport{model}}, Model: "test"})
			m, err := c.store.PostUserMessage("pm:demo", "拆一下任务", "")
			if err != nil {
				t.Fatal(err)
			}
			a.Handle(m)
			a.Wait()
			ms, err := c.store.Messages("pm:demo")
			if err != nil {
				t.Fatal(err)
			}
			b := ms[len(ms)-1].Body
			if got, _ := b["text"].(string); strings.TrimSpace(got) != tc.want || b["replyNotice"] != nil {
				t.Fatalf("reply %q notice %v", got, b["replyNotice"])
			}
			if len(bodies) != 2 {
				t.Fatalf("%d model calls", len(bodies))
			}
			if bodies[0]["max_tokens"] == nil {
				t.Fatal("no output cap sent")
			}
			tc.check(t, bodies)
		})
	}
}
