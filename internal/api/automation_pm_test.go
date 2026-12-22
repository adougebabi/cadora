package api_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/pm"
	"cadora/internal/provider"
)

type automationReportModel struct{ provider.Mock }

func (automationReportModel) Chat(context.Context, provider.Request) (provider.Response, error) {
	return provider.Response{Message: provider.Message{Content: "今天合并了进度页。"}}, nil
}

func TestPMAutomationChatAndProjectList(t *testing.T) {
	c := queueClient(t)
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, model.Beijing)
	c.store.Now = func() time.Time { return now }
	const projectID = "demo"
	agent := pm.New(c.store, provider.Mock{})
	agent.AutomationModel = func(string) provider.Provider { return automationReportModel{} }
	const conv = "pm:" + projectID
	say := func(prompt string) string {
		t.Helper()
		m, err := c.store.PostUserMessage(conv, prompt, "")
		if err != nil {
			t.Fatal(err)
		}
		agent.Handle(m)
		agent.Wait()
		return m.ID
	}
	const request = "每天 18 点给我汇报一下进度"
	source := say(request)
	messages, err := c.store.Messages(conv)
	if err != nil || len(messages) != 3 || messages[1].Kind != "progress" || messages[2].Kind != "text" {
		t.Fatalf("messages = %+v, %v", messages, err)
	}
	reply, _ := messages[2].Body["text"].(string)
	for _, want := range []string{"每日汇报", "每天 18:00", "北京时间 12-22 18:00", "自动化页", "停用", "让我改"} {
		if !strings.Contains(reply, want) {
			t.Errorf("reply %q is missing %q", reply, want)
		}
	}
	if got := messages[1].Body["summary"]; got != "建了自动化《每日汇报》（每天 18:00），下次 12-22 18:00" {
		t.Errorf("summary = %q", got)
	}
	findDaily := func() map[string]any {
		t.Helper()
		code, body, _ := c.do("GET", "/api/v1/projects/"+projectID+"/automations", "")
		items, ok := body["items"].([]any)
		if code != 200 || !ok {
			t.Fatalf("GET automations = %d, %v", code, body)
		}
		for _, raw := range items {
			item := raw.(map[string]any)
			if item["name"] == "每日汇报" {
				return item
			}
		}
		t.Fatalf("每日汇报 missing from %v", items)
		return nil
	}
	item := findDaily()
	stored, err := c.store.GetAutomation(projectID, item["id"].(string))
	if err != nil || stored.SourceMsg != source {
		t.Fatalf("stored automation = %+v, %v", stored, err)
	}
	if item["createdBy"] != "pm" || item["source"] != "pm" || item["prompt"] != request || item["target"] != "pm" || item["enabled"] != true {
		t.Fatalf("created automation = %v", item)
	}

	now = time.UnixMilli(stored.NextRunAt)
	agent.AutomationsDue()
	agent.Wait()
	messages, err = c.store.Messages(conv)
	if err != nil {
		t.Fatal(err)
	}
	sent := false
	for _, m := range messages {
		if m.Author == "pm" && m.Body["automationId"] == stored.ID && m.Body["text"] == "今天合并了进度页。" {
			sent = true
		}
	}
	if !sent {
		t.Fatalf("scheduled report for %s missing from %+v", stored.ID, messages)
	}

	say("把每日汇报停了")
	stopped := findDaily()
	if stopped["id"] != item["id"] || stopped["enabled"] != false || stopped["nextRunAt"] != nil || stopped["nextRunText"] != "已停用" {
		t.Fatalf("stopped automation = %v", stopped)
	}
}
