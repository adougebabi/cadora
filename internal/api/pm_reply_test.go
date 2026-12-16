package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"testing/iotest"

	"cadora/internal/pm"
	"cadora/internal/provider"
)

type interruptedStream struct{ handlerTransport }

func (s interruptedStream) RoundTrip(req *http.Request) (*http.Response, error) {
	res, err := s.handlerTransport.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	res.Body = io.NopCloser(io.MultiReader(res.Body, iotest.ErrReader(io.ErrUnexpectedEOF)))
	return res, nil
}

func TestPMReplyIntegrity(t *testing.T) {
	const partial = "我已经检查到第"
	const head = "我整理了检查结果。"
	detail := strings.Repeat("每一段都要原样保留。", 1200) + "\n\n第二段包含表情 🧑‍💻。\n最后一段核对完毕 ✅。"
	pages := map[string][]any{}
	for _, tc := range []struct{ name, text, end, status string }{
		{"length", partial, "length", "length"},
		{"json", partial, "length", "length"},
		{"eof", partial, "", "unconfirmed"},
		{"error", partial, "error", "read_error"},
		{"malformed", partial, "error", "read_error"},
		{"stop", head + "\n" + detail, "stop", ""},
		{"tools", "我查过任务了。", "tool_calls", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := queueClient(t)
			first := true
			model := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.name == "json" {
					if first {
						first = false
						w.WriteHeader(http.StatusBadRequest) // Force the non-streaming fallback.
						return
					}
					w.Header().Set("Content-Type", "application/json")
					fmt.Fprintf(w, `{"choices":[{"message":{"content":%q},"finish_reason":"length"}]}`, tc.text)
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				if tc.name == "tools" && first {
					first = false
					fmt.Fprintln(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call1","function":{"name":"list_tasks","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`)
					return
				}
				raw, _ := json.Marshal(tc.text)
				fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%s}}]}\n\n", raw)
				switch tc.name {
				case "eof", "error":
					return
				case "malformed":
					fmt.Fprintln(w, "data: {")
					return
				case "tools":
					fmt.Fprintln(w, "data: [DONE]")
					return
				}
				fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":%q}]}\n\n", tc.end)
				if tc.name == "length" {
					fmt.Fprintln(w, "data: [DONE]")
				}
			})
			client := &http.Client{Transport: handlerTransport{model}}
			if tc.name == "error" {
				client.Transport = interruptedStream{handlerTransport{model}}
			}
			a := pm.New(c.store, &provider.OpenAI{BaseURL: "http://model", HTTP: client, Model: "test"})
			m, err := c.store.PostUserMessage("pm:demo", "请核对检查结果", "")
			if err != nil {
				t.Fatal(err)
			}
			a.Handle(m)
			a.Wait()
			ms, err := c.store.Messages("pm:demo")
			if err != nil {
				t.Fatal(err)
			}
			code, _, page := c.do("GET", "/api/v1/conversations/pm:demo/messages?limit=3", "")
			if code != 200 || len(page) != 3 {
				t.Fatalf("page %d size %d", code, len(page))
			}
			pages[tc.name] = page
			progress := page[1].(map[string]any)
			for _, b := range []map[string]any{ms[len(ms)-1].Body, page[2].(map[string]any)} {
				got, _ := b["text"].(string)
				if tc.name == "stop" {
					got += "\n" + fmt.Sprint(b["detail"])
				}
				status, _ := b["replyStatus"].(string)
				if (status == "read_error" || status == "unconfirmed") && b["retryOf"] != m.ID {
					t.Fatalf("missing retry for %s", status)
				}
				want := tc.text
				if tc.end == "length" {
					// The model keeps hitting its limit: PM asks it to go on MaxContinues times, then gives up.
					want = strings.Repeat(tc.text, 1+pm.MaxContinues)
					if b["retryOf"] != m.ID {
						t.Fatal("missing retry for length")
					}
				}
				if got != want || status != tc.status || b["streaming"] == true {
					t.Fatalf("got %d bytes, status %q", len(got), status)
				}
				if progress["done"] != true || progress["replyStatus"] != b["replyStatus"] || progress["replyNotice"] != b["replyNotice"] {
					t.Fatalf("progress %v", progress)
				}
				if status != "" && (progress["summary"] != b["replyNotice"] || b["replyNotice"] == nil) {
					t.Fatalf("progress %v", progress)
				}
				if tc.end == "length" && b["finishReason"] != "length" {
					t.Fatal("lost length")
				}
			}
		})
	}
	if path := os.Getenv("T256_PAGES"); path != "" {
		data, err := json.Marshal(pages)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
