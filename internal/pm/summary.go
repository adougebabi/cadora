package pm

import (
	"context"
	"strings"
	"time"

	"cadora/internal/provider"
)

// assistChat sends rewriting work (summaries, failure explanations) to the helper model when one is set in
// 设置 → 模型来源, otherwise to PM's model as before. A failed helper call is not retried on PM: the caller's
// own fallback (recent-requests list, first failing check) takes over. Usage is booked as kind 'assist' for the
// helper and 'pm' for PM's model, so the two stay apart in usage_ledger.
func (a *Agent) assistChat(ctx context.Context, projectID string, req provider.Request) (provider.Response, error) {
	if a.Assist != nil {
		if p := a.Assist.Current(); p != nil {
			res, err := p.Chat(ctx, req)
			if err == nil && projectID != "" {
				a.Store.RecordAssistUsage(projectID, p.Name(), int64(res.Usage.PromptTokens), int64(res.Usage.CompletionTokens), provider.Cost(p, res.Usage))
			}
			return res, err
		}
	}
	res, err := a.Provider.Chat(ctx, req)
	if err == nil && projectID != "" && (res.Usage.PromptTokens > 0 || res.Usage.CompletionTokens > 0) {
		a.Store.RecordPMUsage(projectID, int64(res.Usage.PromptTokens), int64(res.Usage.CompletionTokens), provider.Cost(a.Provider, res.Usage))
	}
	return res, err
}

// maybeSummarize rewrites the rolling summary when enough PM-chat messages piled up (design §7.4).
// Decisions and constraints live in their own tables and are never summarised.
func (a *Agent) maybeSummarize(ctx context.Context, projectID string) {
	n, upTo, err := a.Store.UnsummarizedCount(projectID)
	if err != nil || n < SummarizeAfter {
		return
	}
	st, _ := a.Store.PMState(projectID)
	recent, _ := a.Store.RecentMessages("pm:"+projectID, n)
	var b strings.Builder
	b.WriteString("旧摘要：\n" + firstOr(st.Summary, "（无）") + "\n\n新的对话：\n")
	for _, m := range recent {
		if t := chatText(m); t != "" {
			who := "PM"
			if m.Author == "user" {
				who = "他"
			}
			b.WriteString(who + "：" + t + "\n")
		}
	}
	res, err := a.assistChat(ctx, projectID, provider.Request{Messages: []provider.Message{
		{Role: "system", Content: "把对话整理成不超过 600 字的摘要，只记对话层面的东西：他最近在意什么、他的偏好、聊到一半的话题、还没变成任务的想法。不要写任务状态，不要写决策和约束（它们另有记录）。"},
		{Role: "user", Content: b.String()},
	}})
	a.recordUsage(projectID, res.Usage)
	summary := ""
	if err == nil && len(res.Message.ToolCalls) == 0 {
		summary = strings.TrimSpace(res.Message.Content)
	}
	if summary == "" || strings.HasPrefix(summary, "我在") {
		// Mock or a failed call: keep the person's recent requests as a plain list.
		var lines []string
		for _, m := range recent {
			if m.Author == "user" {
				if t := chatText(m); t != "" {
					lines = append(lines, "- "+truncate(t, 60))
				}
			}
		}
		if len(lines) > 10 {
			lines = lines[len(lines)-10:]
		}
		summary = "他最近说过：\n" + strings.Join(lines, "\n")
	}
	a.Store.SaveSummary(projectID, summary, upTo)
}

// ExplainFailure turns a verification failure report into one or two plain sentences for the person.
// It only explains; the checks already decided the result. Mock (or a failed call) gives the first failing line.
func (a *Agent) ExplainFailure(projectID, report string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	res, err := a.assistChat(ctx, projectID, provider.Request{Messages: []provider.Message{
		{Role: "system", Content: "用一两句中文向不看代码的人解释这次验收为什么没通过，说清是哪里不对、会影响什么。不要判断是否该通过，不要给修复代码，不要客套。"},
		{Role: "user", Content: report},
	}})
	a.recordUsage(projectID, res.Usage)
	if err == nil && len(res.Message.ToolCalls) == 0 {
		if text := strings.TrimSpace(res.Message.Content); text != "" && !strings.HasPrefix(text, "我在") && !strings.HasPrefix(text, "好的") {
			return text
		}
	}
	for _, l := range strings.Split(report, "\n") {
		if l = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(l), "-")); strings.Contains(l, "未通过") {
			return l
		}
	}
	return ""
}
