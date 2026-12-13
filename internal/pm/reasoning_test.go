package pm_test

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"

	"cadora/internal/provider"
)

// thinker behaves like DeepSeek in thinking mode: every reply carries reasoning, and an assistant message
// with tool calls sent back without its reasoning is refused (400).
type thinker struct{ calls atomic.Int32 }

func (*thinker) Name() string { return "thinker" }
func (p *thinker) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	n := p.calls.Add(1)
	for _, m := range req.Messages {
		if m.Role == "assistant" && len(m.ToolCalls) > 0 && m.ReasoningContent == "" {
			return provider.Response{}, errors.New("model API returned 400: The `reasoning_content` in the thinking mode must be passed back to the API.")
		}
	}
	if n < 3 {
		return provider.Response{Message: provider.Message{Role: "assistant", ReasoningContent: "先看看任务", ToolCalls: []provider.ToolCall{{
			ID: "c", Type: "function", Function: provider.FunctionCall{Name: "list_tasks", Arguments: "{}"}}}}}, nil
	}
	return provider.Response{Message: provider.Message{Role: "assistant", ReasoningContent: "够了", Content: "队列正常。"}}, nil
}

// A thinking model's reasoning goes back with its tool calls, so a multi-step turn is not refused.
func TestReasoningGoesBackWithToolCalls(t *testing.T) {
	p := &thinker{}
	st, a := setup(t, p)
	say(t, st, a, "pm:demo", "看看现在什么情况", "")
	if got := last(st, "pm:demo")["text"]; got != "队列正常。" {
		t.Fatalf("reply = %v", got)
	}
}
