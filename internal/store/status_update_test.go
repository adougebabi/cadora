package store

import (
	"path/filepath"
	"testing"
)

func TestStatusUpdateLevels(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "status.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	for _, tc := range []struct {
		kind, text, detail, level, summary string
	}{
		{kind: "event", text: "我把 T-361 合并到 dev 了（8e1f86a），顺手解决了冲突", level: "milestone", summary: "合并成功"},
		{kind: "text", text: "已人工确认并合并至 dev", level: "milestone", summary: "确认并合并"},
		{kind: "event", text: "T-420 知识已写入仓库并成功合并到 dev", level: "milestone", summary: "知识写入成功"},
		{kind: "event", text: "「群聊改版」这批 3 个任务我都合并完了，这批需求全部收尾。", level: "milestone", summary: "任务完成"},
		{kind: "event", text: "有人在任务流程外推送了 dev（22c7275），我让还没合并的 T-361 各同步一次最新的 dev 并重跑检查", level: "abnormal", summary: "外部推送触发重跑"},
		{kind: "event", text: "T-361 这次没合并成功，我再试一次", detail: "推送任务分支失败：git push: exit status 1", level: "abnormal", summary: "推送失败"},
		{kind: "event", text: "T-361 这次没合并成功，我再试一次", detail: "推送到 dev 失败（可能刚有别的提交，重试即可）：git push: exit status 1", level: "abnormal", summary: "推送失败"},
		{kind: "event", text: "T-361 的合并冲突我没能解决，交回给开发 bot 处理", level: "abnormal", summary: "合并冲突"},
		{kind: "event", text: "T-361 卡住了，空间上的 Codex 额度用尽，我等额度恢复可用后再试", level: "abnormal", summary: "额度受限"},
		{kind: "event", text: "队列卡住了，我查了排队记录，T-361 还没满足开工条件", level: "abnormal", summary: "任务卡住"},
		{kind: "event", text: "我暂停了 T-361 的合并，请按详情处理合并检查问题后再重试。", level: "abnormal", summary: "暂缓自动合并"},
		{kind: "event", text: "T-361 这次没合并成功，我再试一次", level: "process", summary: "自动合并重试"},
		{kind: "event", text: "我开始把 T-361 合并到 dev（在 oracle-vps 上），这是第 2 次尝试", level: "process", summary: "自动合并重试"},
		{kind: "text", text: (CleanupTotals{Directories: 8, Branches: 1, Bytes: 2201170739}).text(), level: "process", summary: "清理工作目录 2.05GB"},
		{kind: "text", text: (CleanupTotals{Directories: 1, Bytes: 512}).text(), level: "process", summary: "清理工作目录 不足 0.01MB"},
		{kind: "text", text: (CleanupTotals{Directories: 1, Unknown: true}).text(), level: "process", summary: "清理工作目录（容量未知）"},
		{kind: "event", text: "我拉取了最新的 dev", level: "process", summary: "拉取代码"},
		{kind: "event", text: "好，我开了 T-420 把它提交到仓库", detail: "写入路径：.cadora/rules/inbox-reminder-additive.md", level: "process", summary: "写入路径"},
	} {
		t.Run(tc.summary, func(t *testing.T) {
			conv, author := "group:demo", "pm"
			body := map[string]any{"text": tc.text}
			if tc.kind == "text" {
				conv = "pm:demo"
				body[systemNoticeKey] = true
			}
			if tc.detail != "" {
				body["detail"] = tc.detail
			}
			m, err := insertMessage(tx, s.now(), conv, author, tc.kind, body)
			if err != nil {
				t.Fatal(err)
			}
			if m.Body["level"] != tc.level || m.Body["statusSummary"] != tc.summary {
				t.Fatalf("%q: got (%v, %v), want (%q, %q)", tc.text, m.Body["level"], m.Body["statusSummary"], tc.level, tc.summary)
			}
		})
	}

	for _, tc := range []struct {
		kind, author string
		body         map[string]any
	}{
		{"result", "pm", map[string]any{"headline": "已人工确认并合并至 dev"}},
		{"dispatch", "pm", map[string]any{"text": "合并冲突"}},
		{"text", "pm", map[string]any{"draftState": "open", "summary": "任务完成"}},
		{"event", "pm", map[string]any{"quota": map[string]any{}, "text": "额度受限"}},
		{"event", "user", map[string]any{"text": "任务完成"}},
		{"progress", "pm", map[string]any{"summary": "正在拉取"}},
	} {
		t.Run("unchanged/"+tc.kind, func(t *testing.T) {
			m, err := insertMessage(tx, s.now(), "group:demo", tc.author, tc.kind, tc.body)
			if err != nil {
				t.Fatal(err)
			}
			if m.Body["level"] != nil || m.Body["statusSummary"] != nil {
				t.Fatalf("unexpected status metadata: %v", m.Body)
			}
		})
	}
}
