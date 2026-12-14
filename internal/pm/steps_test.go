package pm_test

import (
	"context"
	"sync/atomic"
	"testing"

	"cadora/internal/pm"
	"cadora/internal/provider"
)

// lookForever keeps looking things up while it has tools, and answers once it has none.
type lookForever struct{ calls atomic.Int32 }

func (*lookForever) Name() string { return "look-forever" }
func (p *lookForever) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	p.calls.Add(1)
	if len(req.Tools) == 0 || req.NoToolCalls {
		return provider.Response{Message: provider.Message{Role: "assistant", Content: "查到一半：队列正常，原型还没看完。"}}, nil
	}
	return provider.Response{Message: provider.Message{Role: "assistant", ToolCalls: []provider.ToolCall{{
		ID: "c", Type: "function", Function: provider.FunctionCall{Name: "list_tasks", Arguments: "{}"}}}}}, nil
}

// A turn that runs out of steps still ends in an answer from what PM found, not a "没想清楚" give-up.
func TestOutOfStepsStillAnswers(t *testing.T) {
	p := &lookForever{}
	st, a := setup(t, p)
	say(t, st, a, "pm:demo", "看看现在什么情况", "")
	if got := last(st, "pm:demo")["text"]; got != "查到一半：队列正常，原型还没看完。" {
		t.Fatalf("reply = %v", got)
	}
	if n := p.calls.Load(); n != pm.MaxSteps {
		t.Fatalf("model calls = %d, want %d", n, pm.MaxSteps)
	}
}
