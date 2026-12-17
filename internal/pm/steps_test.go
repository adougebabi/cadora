package pm_test

import (
	"context"
	"slices"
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

type ignoreNoToolCalls struct{ calls atomic.Int32 }

func (*ignoreNoToolCalls) Name() string { return "ignore-no-tool-calls" }
func (p *ignoreNoToolCalls) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	p.calls.Add(1)
	if len(req.Tools) == 0 {
		return provider.Response{Message: provider.Message{Role: "assistant", Content: "已汇总现有进展。"}}, nil
	}
	return provider.Response{Message: provider.Message{Role: "assistant", ToolCalls: []provider.ToolCall{{
		ID: "c", Type: "function", Function: provider.FunctionCall{Name: "list_tasks", Arguments: "{}"}}}}}, nil
}

// If a model ignores NoToolCalls and emits a tool call with empty text, PM retries once with Tools omitted.
func TestOutOfStepsRetriesWithoutToolsWhenEmpty(t *testing.T) {
	p := &ignoreNoToolCalls{}
	st, a := setup(t, p)
	say(t, st, a, "pm:demo", "看看现在什么情况", "")
	if got := last(st, "pm:demo")["text"]; got != "已汇总现有进展。" {
		t.Fatalf("reply = %v", got)
	}
	if n := p.calls.Load(); n != pm.MaxSteps+1 {
		t.Fatalf("model calls = %d, want %d", n, pm.MaxSteps+1)
	}
}

type progressModel struct {
	provider.Mock
	call func(provider.Request) provider.Response
}

func (p progressModel) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	return p.call(req), nil
}

func TestActiveStepFollowsToolCallsAfterStreaming(t *testing.T) {
	for _, conv := range []string{"pm:demo", "group:demo"} {
		t.Run(conv, func(t *testing.T) {
			round := 0
			p := &progressModel{}
			st, a := setup(t, p)
			check := func(want string) {
				t.Helper()
				messages, err := st.Messages(conv)
				if err != nil {
					t.Error(err)
					return
				}
				var active []string
				for _, m := range messages {
					if m.Kind != "progress" {
						continue
					}
					steps, _ := m.Body["steps"].([]any)
					for _, raw := range steps {
						step, _ := raw.(map[string]any)
						if step["state"] == "active" {
							label, _ := step["label"].(string)
							active = append(active, label)
						}
					}
				}
				if !slices.Equal(active, []string{want}) {
					t.Errorf("active steps = %v, want [%s]", active, want)
				}
			}
			p.call = func(req provider.Request) provider.Response {
				round++
				if round == 1 {
					check("理解你的需求")
					req.OnDelta("先查一下")
					check("写回复")
					return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{
						ID: "lookup", Type: "function", Function: provider.FunctionCall{Name: "list_tasks", Arguments: "{}"},
					}}}}
				}
				check("查看任务和约束")
				req.OnDelta("我查过任务了。")
				check("写回复")
				return provider.Response{Message: provider.Message{Content: "我查过任务了。"}}
			}
			say(t, st, a, conv, "查一下任务", "")
			if round != 2 {
				t.Fatalf("rounds = %d, want 2", round)
			}
		})
	}
}
