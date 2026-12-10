package pm

import (
	"context"
	"strings"

	"cadora/internal/provider"
)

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
	res, err := a.Provider.Chat(ctx, provider.Request{Messages: []provider.Message{
		{Role: "system", Content: "把对话整理成不超过 600 字的摘要，只记对话层面的东西：他最近在意什么、他的偏好、聊到一半的话题、还没变成任务的想法。不要写任务状态，不要写决策和约束（它们另有记录）。"},
		{Role: "user", Content: b.String()},
	}})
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
