package pm

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

var automationTools = append(slices.Clone(reportTools), "list_automations")

// AutomationsDue claims due runs before queuing them in the project's PM conversation.
func (a *Agent) AutomationsDue() {
	runs, err := a.Store.DueAutomations(a.Store.Now())
	if err != nil {
		a.Log.Printf("pm: due automations: %v", err)
		return
	}
	for _, run := range runs {
		a.enqueue(job{conversation: "pm:" + run.Automation.ProjectID, automation: &run})
	}
}

func (a *Agent) automationTurn(ctx context.Context, conv string, j *store.AutomationJob) error {
	item := j.Automation
	runID := j.Run.ID
	current, err := a.Store.GetAutomation(item.ProjectID, item.ID)
	if err != nil {
		return a.finishAutomationRun(runID, "", err)
	}
	if !current.Enabled {
		return a.Store.FinishAutomationRun(runID, model.AutomationRunSkipped, "", "")
	}

	pmBot := a.pmBot(item.ProjectID)
	a.setPM(pmBot, "working", "自动化："+item.Name)
	defer a.setPM(pmBot, "idle", "")

	note := fmt.Sprintf("%s到点执行自动化《%s》（%s）。这是系统通知，不是他新发的消息。按下面的要求做，只能用查看类工具，不能建任务或改动任何东西；需要建任务就在消息里提出，等他回复。没有值得说的就只回复 SKIP。要求：%s",
		ReportMarker, item.Name, item.ScheduleText(), item.Prompt)
	reply, _, err := a.lookTurn(ctx, item.ProjectID, conv, note, automationTools, true, "", effortTalk)
	if err != nil || reply == "" || strings.EqualFold(reply, "SKIP") {
		return a.finishAutomationRun(runID, "", err)
	}

	text, detail := store.FormatPMText(reply, "")
	body := map[string]any{"text": text, "automationId": item.ID}
	if detail != "" {
		body["detail"] = detail
	}
	msg, err := a.Store.PostMessage(item.Target+":"+item.ProjectID, "pm", "text", body)
	return a.finishAutomationRun(runID, msg.ID, err)
}

func (a *Agent) finishAutomationRun(runID, messageID string, runErr error) error {
	if runErr != nil {
		err := a.Store.FinishAutomationRun(runID, model.AutomationRunFailed, runErr.Error(), "")
		return errors.Join(runErr, err)
	}
	return a.Store.FinishAutomationRun(runID, model.AutomationRunDone, "", messageID)
}
