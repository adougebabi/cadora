package pm_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"cadora/internal/provider"
)

// T-157 C3 & C4: even if the underlying LLM replies with template fields, status codes or logs,
// PM stores one colloquial conclusion-first sentence in text and folds technical details into detail.
func TestPMReplyFoldsTemplateAndTechDetails(t *testing.T) {
	var sawToneRule atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []provider.Message `json:"messages"`
		}
		json.NewDecoder(r.Body).Decode(&req)
		for _, m := range req.Messages {
			if m.Role == "system" && strings.Contains(m.Content, "不要罗列") && strings.Contains(m.Content, "<details>") {
				sawToneRule.Store(true)
			}
		}
		reply := "T-9 刚才构建卡在接口超时了，我先给它切备用引擎重跑。另外我也翻了下最近三次运行记录。\n状态：blocked\n错误码：HTTP 502\n请求数：64\n```log\n2026-12-12 14:10:00 ERROR upstream 502 Bad Gateway\n```"
		json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{
				"message": map[string]any{"role": "assistant", "content": reply},
			}},
		})
	}))
	defer srv.Close()

	st, a := setup(t, &provider.OpenAI{BaseURL: srv.URL, Key: "k", Model: "test"})
	say(t, st, a, "pm:demo", "T-9 怎么没动了", "")

	if !sawToneRule.Load() {
		t.Fatal("system prompt must instruct PM on colloquial tone and <details> folding")
	}
	r := last(st, "pm:demo")
	text, _ := r["text"].(string)
	detail, _ := r["detail"].(string)
	if text != "T-9 刚才构建卡在接口超时了，我先给它切备用引擎重跑。" {
		t.Fatalf("PM text must be one colloquial sentence, got %q", text)
	}
	for _, bad := range []string{"状态：", "错误码", "502", "请求数", "64", "ERROR"} {
		if strings.Contains(text, bad) {
			t.Fatalf("PM text leaked %q: %q", bad, text)
		}
	}
	for _, want := range []string{"HTTP 502", "请求数：64", "upstream 502 Bad Gateway"} {
		if !strings.Contains(detail, want) {
			t.Fatalf("PM detail missing %q: %q", want, detail)
		}
	}
}

type badGateway struct{}

func (badGateway) Name() string { return "bad-gateway" }
func (badGateway) Chat(context.Context, provider.Request) (provider.Response, error) {
	return provider.Response{}, &provider.HTTPError{Status: 502, Body: "Bad Gateway"}
}

// T-157 C3 & C4: provider failures speak in first-person colloquial Chinese and fold the HTTP error into detail.
func TestPMProviderErrorFoldsStatusCodeIntoDetail(t *testing.T) {
	st, a := setup(t, badGateway{})
	say(t, st, a, "pm:demo", "帮我看下进度", "")
	r := last(st, "pm:demo")
	text, _ := r["text"].(string)
	detail, _ := r["detail"].(string)
	if !strings.Contains(text, "我") || strings.Contains(text, "502") || strings.Contains(text, "Bad Gateway") {
		t.Fatalf("error text should be colloquial first-person without raw status code: %q", text)
	}
	if !strings.Contains(detail, "502") {
		t.Fatalf("raw HTTP error should be folded into detail: %q", detail)
	}
}
