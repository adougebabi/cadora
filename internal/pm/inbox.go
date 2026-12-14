package pm

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"cadora/internal/model"
)

// inboxTurn answers in the inbox chat. The inbox lists itself without a model (design §7.5); when the
// person asks something, it summarises what waits, per project. It never changes project state.
func (a *Agent) inboxTurn(_ context.Context, j job) error {
	items, err := a.Store.Inbox()
	if err != nil {
		return err
	}
	items = slices.DeleteFunc(items, func(it model.InboxItem) bool { return it.Waiting })
	projects, err := a.Store.Projects()
	if err != nil {
		return err
	}
	var issues []string
	names := map[string]string{}
	for _, p := range projects {
		names[p.ID] = p.Name
		queue, err := a.Store.Queue(p.ID)
		if err != nil {
			return err
		}
		for _, q := range queue {
			if q.QueueWait == "dependency_error" {
				issues = append(issues, p.Name+" "+q.ID+" "+q.Waiting)
			}
		}
	}
	extra := ""
	if len(issues) > 0 {
		extra = "我发现以下依赖异常，请修正上游编号。\n" + strings.Join(issues, "\n")
	}
	if len(items) == 0 && extra != "" {
		_, err = a.Store.PostMessage("inbox", "inbox", "text", map[string]any{"text": extra})
		return err
	}
	if len(items) == 0 {
		_, err := a.Store.PostMessage("inbox", "inbox", "text", map[string]any{"text": "现在没有等你处理的事。"})
		return err
	}
	per := map[string]int{}
	order := []string{}
	for _, it := range items {
		key := firstOr(names[it.ProjectID], "全局")
		if per[key] == 0 {
			order = append(order, key)
		}
		per[key]++
	}
	parts := []string{}
	for _, k := range order {
		parts = append(parts, fmt.Sprintf("%s %d 项", k, per[k]))
	}
	text := fmt.Sprintf("一共 %d 项等你处理：%s。最上面的是「%s」。要改哪个项目的事，去那个项目的 PM 对话里说。", len(items), strings.Join(parts, "，"), items[0].Title)
	if extra != "" {
		text += "\n" + extra
	}
	_, err = a.Store.PostMessage("inbox", "inbox", "text", map[string]any{"text": text})
	return err
}

func firstOr(v, def string) string {
	if v == "" {
		return def
	}
	return v
}
