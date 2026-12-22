package pm

import (
	"context"
	"errors"
	"io"
	"log"
	"slices"
	"strings"
	"testing"
	"time"

	"cadora/internal/chatmodel"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

type automationProvider func(provider.Request) (provider.Response, error)

func (automationProvider) Name() string { return "automation test" }
func (p automationProvider) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	return p(req)
}

func automationFixture(t *testing.T, p provider.Provider, target string) (*Agent, *model.Automation, *time.Time) {
	t.Helper()
	s, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, model.Beijing)
	s.Now = func() time.Time { return now }
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("demo", []byte(`{"retroWindows":[{"start":"01:00","end":"02:00"}]}`)); err != nil {
		t.Fatal(err)
	}
	a := New(s, p)
	a.Log = log.New(io.Discard, "", 0)
	item, err := s.CreateAutomation("demo", store.CreateAutomationInput{
		Name: "查进度", Prompt: "只看今天的合并", Target: target,
		Schedule: model.AutomationSchedule{Kind: "interval", Minutes: 30},
	}, "user", "user", "")
	if err != nil {
		t.Fatal(err)
	}
	now = time.UnixMilli(item.NextRunAt)
	return a, item, &now
}

func checkAutomationRuns(t *testing.T, a *Agent, id string, count int, state, errText string) model.AutomationRun {
	t.Helper()
	runs, err := a.Store.AutomationRuns(id, 20)
	if err != nil || len(runs) != count || runs[0].State != state || runs[0].Error != errText {
		t.Fatalf("runs = %+v, %v", runs, err)
	}
	return runs[0]
}

func TestWatchRunsDueAutomation(t *testing.T) {
	for _, target := range []string{"pm", "group"} {
		t.Run(target, func(t *testing.T) {
			called := make(chan provider.Request, 1)
			a, item, _ := automationFixture(t, automationProvider(func(req provider.Request) (provider.Response, error) {
				called <- req
				return provider.Response{Message: provider.Message{Content: "今天合并了进度页。\n<details>检查通过。</details>"}}, nil
			}), target)
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			done := make(chan struct{})
			go func() {
				defer close(done)
				a.Watch(ctx, time.Millisecond)
			}()
			defer func() {
				cancel()
				<-done
				a.Wait()
			}()
			select {
			case req := <-called:
				note := req.Messages[len(req.Messages)-1].Content
				if !strings.HasPrefix(note, ReportMarker+"到点执行自动化《查进度》（每 30 分钟）") ||
					!strings.HasSuffix(note, "要求：只看今天的合并") {
					t.Errorf("note = %q", note)
				}
			case <-ctx.Done():
				t.Fatal("Watch did not call the model")
			}
			cancel()
			<-done
			a.Wait()
			run := checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunDone, "")
			current, err := a.Store.GetAutomation("demo", item.ID)
			if err != nil || current.LastStatus != "ok" || current.LastRunAt != run.Started {
				t.Fatalf("automation = %+v, %v", current, err)
			}
			for _, conv := range []string{"pm", "group"} {
				ms, err := a.Store.Messages(conv + ":demo")
				if err != nil {
					t.Fatal(err)
				}
				if conv == target {
					if len(ms) != 1 || ms[0].ID != run.MessageID || ms[0].Author != "pm" ||
						ms[0].Body["automationId"] != item.ID || ms[0].Body["text"] != "今天合并了进度页。" ||
						ms[0].Body["detail"] != "检查通过。" {
						t.Fatalf("%s messages = %+v", conv, ms)
					}
				} else if len(ms) != 0 {
					t.Fatalf("unexpected messages in %s: %+v", conv, ms)
				}
			}
		})
	}
}

func TestAutomationSilentReplies(t *testing.T) {
	for _, reply := range []string{" SKIP\n", " \n"} {
		a, item, _ := automationFixture(t, automationProvider(func(provider.Request) (provider.Response, error) {
			return provider.Response{Message: provider.Message{Content: reply}}, nil
		}), "pm")
		a.AutomationsDue()
		a.Wait()
		run := checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunDone, "")
		if ms, err := a.Store.Messages("pm:demo"); err != nil || len(ms) != 0 || run.MessageID != "" {
			t.Fatalf("reply %q posted: %+v, %v", reply, ms, err)
		}
	}
}

func TestAutomationFailureKeepsOriginalErrorAndAdvances(t *testing.T) {
	const rawError = "429 insufficient_quota\n按原样保留"
	calls := 0
	a, item, now := automationFixture(t, automationProvider(func(provider.Request) (provider.Response, error) {
		calls++
		if calls == 1 {
			return provider.Response{}, errors.New(rawError)
		}
		return provider.Response{Message: provider.Message{Content: "SKIP"}}, nil
	}), "pm")
	a.AutomationsDue()
	a.Wait()
	checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunFailed, rawError)
	current, err := a.Store.GetAutomation("demo", item.ID)
	if err != nil || current.LastStatus != "failed" || current.LastError != rawError || !current.Enabled {
		t.Fatalf("automation = %+v, %v", current, err)
	}
	a.AutomationsDue()
	a.Wait()
	if calls != 1 {
		t.Fatalf("same cycle retried: %d calls", calls)
	}
	*now = time.UnixMilli(current.NextRunAt)
	a.AutomationsDue()
	a.Wait()
	checkAutomationRuns(t, a, item.ID, 2, model.AutomationRunDone, "")
}

func TestAutomationFailsWithoutConfiguredPMModel(t *testing.T) {
	a, item, _ := automationFixture(t, nil, "pm")
	resolver := &chatmodel.Resolver{Store: a.Store}
	a.Models = resolver.PM
	a.AutomationModel = resolver.PMForAutomation
	a.AutomationsDue()
	a.Wait()
	checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunFailed, "PM 还没选模型。到 PM 的 bot 卡片里选一个 API 引擎实例。")
}

func TestAutomationDisabledAfterClaim(t *testing.T) {
	a, item, now := automationFixture(t, automationProvider(func(provider.Request) (provider.Response, error) {
		t.Fatal("disabled automation called its model")
		return provider.Response{}, nil
	}), "pm")
	jobs, err := a.Store.DueAutomations(*now)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("due jobs = %+v, %v", jobs, err)
	}
	enabled := false
	if _, err := a.Store.UpdateAutomation("demo", item.ID, store.UpdateAutomationInput{Enabled: &enabled}); err != nil {
		t.Fatal(err)
	}
	if err := a.turn(context.Background(), job{conversation: "pm:demo", automation: &jobs[0]}); err != nil {
		t.Fatal(err)
	}
	run := checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunSkipped, "")
	if ms, err := a.Store.Messages("pm:demo"); err != nil || len(ms) != 0 || run.MessageID != "" {
		t.Fatalf("disabled run posted: %+v, %v", ms, err)
	}
}

func TestAutomationToolWhitelist(t *testing.T) {
	writes := []provider.ToolCall{
		{ID: "1", Type: "function", Function: provider.FunctionCall{Name: "create_tasks", Arguments: `{"tasks":[{"title":"不应创建"}]}`}},
		{ID: "2", Type: "function", Function: provider.FunctionCall{Name: "create_automation", Arguments: `{"name":"不应创建"}`}},
		{ID: "3", Type: "function", Function: provider.FunctionCall{Name: "update_automation", Arguments: `{"enabled":false}`}},
	}
	read := provider.ToolCall{ID: "4", Type: "function", Function: provider.FunctionCall{Name: "list_automations", Arguments: "{}"}}
	calls := 0
	a, item, _ := automationFixture(t, automationProvider(func(req provider.Request) (provider.Response, error) {
		calls++
		var names []string
		for _, tool := range req.Tools {
			names = append(names, tool.Function.Name)
		}
		want := append(slices.Clone(reportTools), "list_automations")
		slices.Sort(want)
		slices.Sort(names)
		if !slices.Equal(names, want) {
			t.Errorf("offered tools = %v, want %v", names, want)
		}
		if calls == 1 {
			return provider.Response{Message: provider.Message{ToolCalls: append(slices.Clone(writes), read)}}, nil
		}
		results := req.Messages[len(req.Messages)-4:]
		for i, call := range writes {
			if results[i].ToolCallID != call.ID || !strings.Contains(results[i].Content, "这一轮只能用这些工具") {
				t.Errorf("write tool result = %+v", results[i])
			}
		}
		if results[3].ToolCallID != read.ID || !strings.Contains(results[3].Content, "查进度") {
			t.Errorf("list_automations result = %+v", results[3])
		}
		return provider.Response{Message: provider.Message{Content: "SKIP"}}, nil
	}), "pm")
	a.AutomationsDue()
	a.Wait()
	checkAutomationRuns(t, a, item.ID, 1, model.AutomationRunDone, "")
	tasks, taskErr := a.Store.Tasks("demo")
	items, listErr := a.Store.ListStoredAutomations("demo")
	current, getErr := a.Store.GetAutomation("demo", item.ID)
	if calls != 2 || taskErr != nil || len(tasks) != 0 || listErr != nil || len(items) != 3 || getErr != nil || !current.Enabled {
		t.Fatalf("calls = %d, tasks = %+v (%v), automations = %+v (%v), current = %+v (%v)", calls, tasks, taskErr, items, listErr, current, getErr)
	}
}

func TestAutomationToolValidationAndReadOnlyList(t *testing.T) {
	a, _, _ := automationFixture(t, provider.Mock{}, "pm")
	tools := toolset(a.Store, "demo", "")

	result, summary := tools.run("create_automation", `{"name":"无效汇报","prompt":"看进度","schedule":{"kind":"interval","minutes":20}}`)
	if !strings.Contains(result, "30–10080 分钟") || summary != "" {
		t.Fatalf("invalid schedule result = %s, %q", result, summary)
	}
	result, summary = tools.run("list_automations", "{}")
	if !strings.Contains(result, "sys:pm_patrol") || !strings.Contains(result, `"scheduleText":"每 30 分钟"`) ||
		!strings.Contains(result, `"lastRunAt":null`) || summary != "" {
		t.Fatalf("list result = %s, %q", result, summary)
	}
	stored, err := a.Store.ListStoredAutomations("demo")
	if err != nil || len(stored) != 1 || stored[0].Name != "查进度" {
		t.Fatalf("stored automations = %+v, %v", stored, err)
	}
}
