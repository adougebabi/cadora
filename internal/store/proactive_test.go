package store_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

func pmMessages(t *testing.T, s *store.Store, conv string) []model.Message {
	t.Helper()
	all, err := s.Messages(conv)
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Message
	for _, m := range all {
		if m.Author == "pm" && (m.Kind == "text" || m.Kind == "event") {
			out = append(out, m)
		}
	}
	return out
}

func msgText(m model.Message) string   { s, _ := m.Body["text"].(string); return s }
func msgDetail(m model.Message) string { s, _ := m.Body["detail"].(string); return s }

// T-157 C1: when all sub-tasks of a batch (parent container) are merged, PM proactively posts a short
// first-person progress update in both group and PM chats without the user asking first.
func TestProactiveBatchMergedParent(t *testing.T) {
	s, sp := mqSetup(t, 1)
	kids, err := s.CreateTasks("demo", "交互优化批次", []store.NewTask{
		{Title: "看板拖动排序", Bot: "demo-dev-1"},
		{Title: "聊天粘贴图片", Bot: "demo-dev-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	parentID := kids[0].ParentID

	// Merge the first child in queue order (newest enters queue front): batch is not done yet.
	mergeChild(t, s, sp, kids[1].ID)
	for _, conv := range []string{"group:demo", "pm:demo"} {
		for _, m := range pmMessages(t, s, conv) {
			if strings.Contains(msgText(m), "全部收尾") {
				t.Fatalf("premature batch completion in %s: %q", conv, msgText(m))
			}
		}
	}

	// Merge the last child: PM proactively announces the batch is all merged.
	mergeChild(t, s, sp, kids[0].ID)
	for _, conv := range []string{"group:demo", "pm:demo"} {
		ms := pmMessages(t, s, conv)
		if len(ms) == 0 {
			t.Fatalf("no PM message in %s", conv)
		}
		last := ms[len(ms)-1]
		text, detail := msgText(last), msgDetail(last)
		if !strings.Contains(text, "交互优化批次") || !strings.Contains(text, parentID) || !strings.Contains(text, "2 个任务") || !strings.Contains(text, "我") {
			t.Fatalf("%s batch message = %q", conv, text)
		}
		if strings.Contains(text, "\n") {
			t.Fatalf("%s batch message must be a single sentence, got %q", conv, text)
		}
		if !strings.Contains(detail, kids[0].ID) || !strings.Contains(detail, kids[1].ID) {
			t.Fatalf("%s batch detail missing children: %q", conv, detail)
		}
	}
}

// T-157 C1: when a wave of 2+ standalone tasks all finish merging and empty the queue, PM proactively
// reports completion once.
func TestProactiveBatchMergedStandaloneWave(t *testing.T) {
	s, sp := mqSetup(t, 1)
	a, err := s.CreateTask("demo", store.NewTask{Title: "修按钮对齐", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.CreateTask("demo", store.NewTask{Title: "补空状态文案", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	mergeChild(t, s, sp, b.ID)
	for _, m := range pmMessages(t, s, "group:demo") {
		if strings.Contains(msgText(m), "队列现在空了") {
			t.Fatalf("premature standalone batch message: %q", msgText(m))
		}
	}
	mergeChild(t, s, sp, a.ID)
	for _, conv := range []string{"group:demo", "pm:demo"} {
		ms := pmMessages(t, s, conv)
		last := ms[len(ms)-1]
		if !strings.Contains(msgText(last), "2 个任务") || !strings.Contains(msgText(last), "合并完") {
			t.Fatalf("%s standalone batch message = %q", conv, msgText(last))
		}
		if !strings.Contains(msgDetail(last), a.ID) || !strings.Contains(msgDetail(last), b.ID) {
			t.Fatalf("%s detail missing tasks: %q", conv, msgDetail(last))
		}
	}
}

// T-157 C2: when the queue gets stuck (engine quota limit), PM proactively sends one message explaining
// where it is stuck and what happens next (deduplicated while unchanged), and sends one recovery message
// once the queue unblocks.
func TestProactiveQueueStuckAndRecoveryQuota(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	first, _ := s.CreateTask("demo", store.NewTask{Title: "任务一", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	reset := c.t.Add(20 * time.Minute).UnixMilli()
	left, limit := 0., 100.
	q := &engine.QuotaReport{Source: "rate_limit_event", Account: "team-1", Window: "five_hour", Remaining: &left, Limit: &limit, Unit: "%", Raw: "HTTP 429 rate limited"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "quota hit", Quota: q, ResetAt: reset}); err != nil {
		t.Fatal(err)
	}
	second, _ := s.CreateTask("demo", store.NewTask{Title: "任务二", Bot: "demo-dev-1"})

	// First sweep detects the queue is stuck on quota limit.
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	groupAfterStuck := pmMessages(t, s, "group:demo")
	pmAfterStuck := pmMessages(t, s, "pm:demo")
	stuckMsg := groupAfterStuck[len(groupAfterStuck)-1]
	if !strings.Contains(msgText(stuckMsg), "卡住了") || !strings.Contains(msgText(stuckMsg), second.ID) || !strings.Contains(msgText(stuckMsg), "12:20") {
		t.Fatalf("stuck message = %q", msgText(stuckMsg))
	}
	if strings.Contains(msgText(stuckMsg), "\n") || strings.Contains(msgText(stuckMsg), "HTTP 429") {
		t.Fatalf("stuck text must be one colloquial sentence without raw codes: %q", msgText(stuckMsg))
	}
	if !strings.Contains(msgDetail(stuckMsg), "5 小时窗口") || !strings.Contains(msgDetail(stuckMsg), second.ID) {
		t.Fatalf("stuck detail should fold quota evidence: %q", msgDetail(stuckMsg))
	}
	if pmLast := pmAfterStuck[len(pmAfterStuck)-1]; msgText(pmLast) != msgText(stuckMsg) {
		t.Fatalf("PM chat should mirror proactive stuck notice: %q vs %q", msgText(pmLast), msgText(stuckMsg))
	}

	// Second sweep while still stuck: deduplicated, no duplicate message.
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if len(pmMessages(t, s, "group:demo")) != len(groupAfterStuck) {
		t.Fatalf("duplicate stuck message posted on unchanged state")
	}

	// Quota resets (space stays online via heartbeat) and sweep resumes tasks: PM proactively announces recovery.
	c.add(21 * time.Minute)
	if _, err := s.Hello(sp, "dev", store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}}, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	groupAfterRecover := pmMessages(t, s, "group:demo")
	if len(groupAfterRecover) != len(groupAfterStuck)+1 {
		t.Fatalf("expected 1 recovery message, got %d new", len(groupAfterRecover)-len(groupAfterStuck))
	}
	rec := groupAfterRecover[len(groupAfterRecover)-1]
	if !strings.Contains(msgText(rec), "恢复") || (!strings.Contains(msgText(rec), first.ID) && !strings.Contains(msgText(rec), second.ID)) {
		t.Fatalf("recovery message = %q", msgText(rec))
	}

	// Subsequent healthy sweep does not repeat the recovery message.
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	if len(pmMessages(t, s, "group:demo")) != len(groupAfterRecover) {
		t.Fatalf("duplicate recovery message posted")
	}
}

// T-157 C2: stalled running task triggers a stuck notice and recovering via requeue triggers recovery.
func TestProactiveQueueStuckOnStalledRunAndRecovery(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "慢任务", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	for i := 0; i < 12; i++ {
		c.add(time.Minute)
		s.RunEvents(sp, run.RunID, nil)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	ms := pmMessages(t, s, "group:demo")
	last := ms[len(ms)-1]
	if !strings.Contains(msgText(last), "卡在 "+task.ID) || !strings.Contains(msgText(last), "重新排队") {
		t.Fatalf("stalled notice = %q", msgText(last))
	}
	if !strings.Contains(msgDetail(last), task.ID) {
		t.Fatalf("stalled detail = %q", msgDetail(last))
	}
	// Run goes overtime and is requeued by Sweep -> queue recovers.
	for i := 0; i < store.RunMinutesBySize["large"]+15; i++ {
		c.add(time.Minute)
		s.RunEvents(sp, run.RunID, nil)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	after := pmMessages(t, s, "group:demo")
	rec := after[len(after)-1]
	if !strings.Contains(msgText(rec), "恢复") || !strings.Contains(msgText(rec), task.ID) {
		t.Fatalf("recovery after stalled run = %q", msgText(rec))
	}
}

// T-157 C2: queue stuck on human WIP cap and recovered once the cap is raised.
func TestProactiveQueueStuckOnWipCapAndRecovery(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":1}`))
	a, _ := s.CreateTask("demo", store.NewTask{Title: "等合并任务", Bot: "demo-dev-1"})
	ver := devToVerify(t, s, sp, a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	b, _ := s.CreateTask("demo", store.NewTask{Title: "后面排队任务", Bot: "demo-dev-1"})

	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	ms := pmMessages(t, s, "pm:demo")
	last := ms[len(ms)-1]
	if !strings.Contains(msgText(last), "待处理上限") || !strings.Contains(msgText(last), "处理完") {
		t.Fatalf("wip cap notice = %q", msgText(last))
	}
	if !strings.Contains(msgDetail(last), b.ID) {
		t.Fatalf("wip cap detail missing queued task: %q", msgDetail(last))
	}

	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":5}`))
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	after := pmMessages(t, s, "pm:demo")
	if rec := after[len(after)-1]; !strings.Contains(msgText(rec), "恢复") || !strings.Contains(msgText(rec), b.ID) {
		t.Fatalf("wip cap recovery = %q", msgText(rec))
	}
}

// T-157 C3 & C4: PM messages with template field lists, logs, request counts or status codes are
// normalized into a single colloquial conclusion-first sentence with technical details folded into detail.
func TestFormatPMTextToneAndDetailFolding(t *testing.T) {
	t.Run("template fields and status codes fold into detail", func(t *testing.T) {
		raw := "状态：阻塞\n任务：T-12\n原因：上游接口超时\n错误码：HTTP 502\n请求数：48\n下一步：切备用引擎重跑"
		headline, detail := store.FormatPMText(raw, "")
		if strings.Contains(headline, "\n") {
			t.Fatalf("headline must be one line: %q", headline)
		}
		for _, bad := range []string{"状态：", "错误码", "502", "请求数", "48"} {
			if strings.Contains(headline, bad) {
				t.Fatalf("headline leaked template/code %q: %q", bad, headline)
			}
		}
		if !strings.Contains(headline, "T-12") || !strings.Contains(headline, "切备用引擎重跑") {
			t.Fatalf("headline lost conclusion/next step: %q", headline)
		}
		for _, want := range []string{"HTTP 502", "请求数：48"} {
			if !strings.Contains(detail, want) {
				t.Fatalf("detail missing %q: %q", want, detail)
			}
		}
	})

	t.Run("explicit details and code blocks fold into detail leaving one sentence", func(t *testing.T) {
		raw := "收到！这批构建先卡在依赖安装了，我切到备用源重跑。另外我顺便看了一眼缓存目录。\n\n<details>\nHTTP 503 Service Unavailable\nrequests=32\n</details>\n```log\nnpm ERR! code ECONNRESET\n```"
		headline, detail := store.FormatPMText(raw, "")
		if strings.HasPrefix(headline, "收到") || strings.Contains(headline, "！") {
			t.Fatalf("headline kept filler or exclamation: %q", headline)
		}
		if headline != "这批构建先卡在依赖安装了，我切到备用源重跑。" {
			t.Fatalf("headline must keep only the first sentence, got %q", headline)
		}
		for _, want := range []string{"HTTP 503", "requests=32", "npm ERR! code ECONNRESET", "缓存目录"} {
			if !strings.Contains(detail, want) {
				t.Fatalf("detail missing %q: %q", want, detail)
			}
		}
	})

	t.Run("inline error code and request count fold out of headline", func(t *testing.T) {
		raw := "T-8 刚才构建报错（错误码 502，请求数 15），我先重新排一次。"
		headline, detail := store.FormatPMText(raw, "")
		for _, bad := range []string{"错误码", "502", "请求数", "15"} {
			if strings.Contains(headline, bad) {
				t.Fatalf("headline leaked inline technical data %q: %q", bad, headline)
			}
		}
		if !strings.Contains(headline, "T-8") || !strings.Contains(headline, "重新排一次") {
			t.Fatalf("headline = %q", headline)
		}
		if !strings.Contains(detail, "错误码 502") || !strings.Contains(detail, "请求数 15") {
			t.Fatalf("detail = %q", detail)
		}
	})

	t.Run("clean colloquial message stays untouched", func(t *testing.T) {
		raw := "我建好 T-3「修按钮对齐」了，派给开发-1去做。"
		headline, detail := store.FormatPMText(raw, "")
		if headline != raw || detail != "" {
			t.Fatalf("clean message altered: headline=%q detail=%q", headline, detail)
		}
	})

	t.Run("store enforces formatting on posted PM messages", func(t *testing.T) {
		s, _, _, _ := spaceSetup(t)
		m, err := s.PostMessage("pm:demo", "pm", "text", map[string]any{
			"text": "队列先卡住了，我帮你切备用引擎重跑。\n错误码：429\n请求数：120\n2026-12-12 14:00:00 ERROR rate limit",
		})
		if err != nil {
			t.Fatal(err)
		}
		if got := fmt.Sprint(m.Body["text"]); got != "队列先卡住了，我帮你切备用引擎重跑。" {
			t.Fatalf("stored text = %q", got)
		}
		if d := fmt.Sprint(m.Body["detail"]); !strings.Contains(d, "429") || !strings.Contains(d, "120") {
			t.Fatalf("stored detail = %q", d)
		}
	})
}
