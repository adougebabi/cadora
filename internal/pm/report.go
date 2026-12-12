package pm

import (
	"context"
	"fmt"
	"strings"
	"time"

	"cadora/internal/provider"
	"cadora/internal/store"
)

// ReportMarker starts the note PM gets when a task it created from the person's message has an outcome
// (design §7.6). It is a system notice, not something the person said.
const ReportMarker = provider.ReportMarker

// reportTools are the tools PM may use while reporting: looking only, never changing anything.
var reportTools = []string{"get_task", "task_runs", "project_status", "list_tasks", "recall"}

// Watch reports task outcomes back to the person until ctx ends (design §7.6).
func (a *Agent) Watch(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			a.ReportPending()
		}
	}
}

// ReportPending queues one PM turn per unreported task outcome. Each outcome is marked as reported first,
// so a failing model never makes PM repeat itself.
func (a *Agent) ReportPending() {
	reps, err := a.Store.PendingReports()
	if err != nil {
		a.Log.Printf("pm: pending reports: %v", err)
		return
	}
	for _, r := range reps {
		if err := a.Store.MarkReported(r.TaskID, r.Key); err != nil {
			a.Log.Printf("pm: mark %s reported: %v", r.TaskID, err)
			continue
		}
		r := r
		a.enqueue(job{conversation: r.Conversation, report: &r})
	}
}

func (a *Agent) reportTurn(ctx context.Context, projectID string, r *store.Report) error {
	note, err := a.reportNote(r)
	if err != nil {
		return err
	}
	pmBot := a.pmBot(projectID)
	a.setPM(pmBot, "working", "回报 "+r.TaskID)
	defer a.setPM(pmBot, "idle", "")

	msgs, err := a.context(projectID, r.Conversation)
	if err != nil {
		return err
	}
	msgs = append(msgs, provider.Message{Role: "user", Content: note})
	tools := toolset(a.Store, projectID, "")
	var defs []provider.Tool
	for _, d := range tools.defs() {
		for _, n := range reportTools {
			if d.Function.Name == n {
				defs = append(defs, d)
			}
		}
	}
	var reply string
	for i := 0; i < 4; i++ {
		res, err := a.Provider.Chat(ctx, provider.Request{Messages: msgs, Tools: defs})
		if err != nil {
			return fmt.Errorf("report %s: %w", r.TaskID, err)
		}
		a.recordUsage(projectID, res.Usage)
		m := res.Message
		if len(m.ToolCalls) == 0 {
			reply = strings.TrimSpace(m.Content)
			break
		}
		msgs = append(msgs, provider.Message{Role: "assistant", Content: m.Content, ToolCalls: m.ToolCalls})
		for _, tc := range m.ToolCalls {
			out := jsonText(map[string]string{"error": "回报时只能查看，不能改动"})
			for _, n := range reportTools {
				if tc.Function.Name == n {
					out, _ = tools.run(tc.Function.Name, tc.Function.Arguments)
				}
			}
			msgs = append(msgs, provider.Message{Role: "tool", ToolCallID: tc.ID, Name: tc.Function.Name, Content: out})
		}
	}
	if reply == "" || strings.HasPrefix(strings.ToUpper(reply), "SKIP") {
		return nil
	}
	_, err = a.Store.PostMessage(r.Conversation, "pm", "text", map[string]any{"text": reply, "taskId": r.TaskID})
	return err
}

// reportNote tells PM what happened. Its first line is a plain statement of the outcome.
func (a *Agent) reportNote(r *store.Report) (string, error) {
	t, err := a.Store.Task(r.TaskID)
	if err != nil {
		return "", err
	}
	var head string
	switch {
	case strings.HasPrefix(r.Key, "decision:"):
		q := ""
		if ds, _ := a.Store.Decisions("open"); ds != nil {
			for _, d := range ds {
				if d.ID == strings.TrimPrefix(r.Key, "decision:") {
					q = d.Question
				}
			}
		}
		head = fmt.Sprintf("%s「%s」需要你拍板：%s", t.ID, t.Title, firstOr(q, "见决策卡片"))
	case r.Key == "done":
		head = fmt.Sprintf("%s「%s」做完了。%s", t.ID, t.Title, truncate(t.Summary, 200))
	case r.Key == "parked":
		head = fmt.Sprintf("%s「%s」停下了：%s", t.ID, t.Title, firstOr(t.ParkedReason, "原因未记录"))
	case r.Key == "canceled":
		head = fmt.Sprintf("%s「%s」已取消。", t.ID, t.Title)
	}
	var b strings.Builder
	b.WriteString(ReportMarker + strings.TrimSpace(head) + "\n\n")
	b.WriteString("这是系统通知，不是他新发的消息。这个任务是你因为他的一条消息建的，现在有了结果，要回到对话里告诉他。\n")
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	fmt.Fprintf(&b, "\n任务：%s「%s」，状态 %s\n", t.ID, t.Title, t.State)
	if t.Summary != "" {
		fmt.Fprintf(&b, "结果摘要：%s\n", truncate(t.Summary, 600))
	}
	if t.LastReport != "" && r.Key != "done" {
		fmt.Fprintf(&b, "最近的失败报告：\n%s\n", truncate(t.LastReport, 800))
	}
	if t.Kind == "parent" {
		tasks, _ := a.Store.Tasks(t.ProjectID)
		b.WriteString("子任务：\n")
		for _, c := range tasks {
			if c.ParentID == t.ID {
				fmt.Fprintf(&b, "- %s「%s」%s %s\n", c.ID, c.Title, c.State, truncate(c.Summary, 120))
			}
		}
	}
	b.WriteString(`
怎么回：
- 用一段话说清楚结果。如果结果回答了他当时的问题（比如他让你分析原因），直接给出答案，不要只说「任务完成了」。
- 停下或要拍板时，说清楚卡在哪、为什么、建议他怎么做。需要细节可以用 get_task、task_runs、project_status 查，但这次不能建任务或改动任何东西。
- 没有值得告诉他的（比如只是完成了一个他不关心的细节），只回复 SKIP。`)
	return b.String(), nil
}
