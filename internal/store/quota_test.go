package store_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

func TestQuotaEvidenceAndExpiry(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "first", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	now := c.t.UnixMilli()
	reset := c.t.Add(15 * time.Minute).UnixMilli()
	left, limit := 0., 100.
	raw := strings.Repeat("x", 650) + " rate limited"
	q := &engine.QuotaReport{Source: "rate_limit_event", Account: "team-1", Window: "five_hour", Remaining: &left, Limit: &limit, Unit: "%", Raw: raw}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "shortened", Quota: q, ResetAt: reset}); err != nil {
		t.Fatal(err)
	}
	for _, pool := range []bool{false, true} {
		queued, _ := s.CreateTask("demo", store.NewTask{Title: fmt.Sprint("queued", pool), Bot: "demo-dev-1", Pool: pool})
		reason := waiting(t, s, queued.ID)
		for _, part := range []string{"My VPS", "Claude Code", "引擎报告", "team-1", "5 小时窗口", "剩余 0% / 上限 100%", run.RunID, "20:15", "重置"} {
			if !strings.Contains(reason, part) {
				t.Fatalf("missing %q in %s", part, reason)
			}
		}
		if strings.Contains(reason, raw) {
			t.Fatal("raw error leaked into queue")
		}
	}
	queue, err := s.Queue("demo")
	if err != nil || len(queue) != 3 {
		t.Fatalf("quota queue: %+v %v", queue, err)
	}
	for _, entry := range queue {
		if entry.QueueWait != "quota" || entry.QueueRank != 0 || !strings.Contains(entry.Waiting, "20:15") {
			t.Fatalf("quota wait: %+v", entry)
		}
	}
	c.add(16 * time.Minute)
	parked, _ := s.Task(task.ID)
	if strings.Contains(parked.ParkedReason, "12:15") || !strings.Contains(parked.ParkedReason, "重新检测") {
		t.Fatal(parked.ParkedReason)
	}
	for _, it := range mustInbox(t, s) {
		if it.Kind == "quota" && !strings.Contains(it.Detail, "重新检测") {
			t.Fatal(it.Detail)
		}
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	lines, err := s.RunLog(run.RunID, 1)
	if err != nil || len(lines) != 1 {
		t.Fatal(lines, err)
	}
	for _, part := range []string{raw, `"remaining":0`, fmt.Sprintf(`"checkedAt":%d`, now), fmt.Sprintf(`"resetAt":%d`, reset), `"spaceId":"my-vps"`} {
		if !strings.Contains(lines[0], part) {
			t.Errorf("missing %q in log", part)
		}
	}
}

func TestQuotaUnknownOrPastReset(t *testing.T) {
	for _, expired := range []bool{false, true} {
		s, c, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		s.CreateTask("demo", store.NewTask{Title: "first", Bot: "demo-dev-1"})
		run, _ := s.NextRun(sp)
		var reset int64
		if expired {
			reset = c.t.Add(-time.Minute).UnixMilli()
		}
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit", ResetAt: reset}); err != nil {
			t.Fatal(err)
		}
		queued, _ := s.CreateTask("demo", store.NewTask{Title: "second", Bot: "demo-dev-1"})
		reason := waiting(t, s, queued.ID)
		for _, part := range []string{"窗口未上报", "剩余 未知", "上限 未知", "本地规则", "21:00", "重试"} {
			if !strings.Contains(reason, part) {
				t.Fatal(reason)
			}
		}
		if strings.Contains(reason, "11:59") {
			t.Fatal(reason)
		}
		c.add(time.Hour)
		if reason = waiting(t, s, queued.ID); !strings.Contains(reason, "重新检测") || strings.Contains(reason, "13:00") {
			t.Fatal(reason)
		}
	}
}

func TestQuickFailureNotQuota(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "fail", Bot: "demo-dev-1"})
	for i := 0; i < 2; i++ {
		run, _ := s.NextRun(sp)
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "unexpected exit"}); err != nil {
			t.Fatal(err)
		}
	}
	reason := waiting(t, s, task.ID)
	if strings.Contains(reason, "额度") || !strings.Contains(reason, "本地暂停") || !strings.Contains(reason, "20:30") {
		t.Fatal(reason)
	}
	for _, it := range mustInbox(t, s) {
		if it.Kind == "quota" {
			t.Fatal(it)
		}
	}
	// T-306 C2/C4: the task names the paused engine, the space counts it, and the pause can be lifted.
	if got, _ := s.Task(task.ID); got.QuotaTarget == nil || !got.QuotaTarget.LocalPause || got.QuotaTarget.Name != "Claude Code" {
		t.Fatal(got.QuotaTarget)
	}
	engine := func() model.EngineState {
		spaces, err := s.Spaces()
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range spaces[0].Engines {
			if e.Name == "Claude Code" {
				return e
			}
		}
		t.Fatal("no engine")
		return model.EngineState{}
	}
	if e := engine(); e.State != "limited" || !e.LocalPause || e.AffectedCount != 1 {
		t.Fatal(e)
	}
	if err := s.ResetQuota(sp, "Claude Code", "alice", 0); err != nil {
		t.Fatal(err)
	}
	if e := engine(); e.State != "ok" || e.LocalPause || e.AffectedCount != 0 || len(e.Resets) != 1 || !e.Resets[0].LocalPause || e.Resets[0].User != "alice" {
		t.Fatal(e)
	}
	if got, _ := s.Task(task.ID); got.QuotaTarget != nil || strings.Contains(got.Waiting, "本地暂停") {
		t.Fatal(got)
	}
	if err := s.ResetQuota(sp, "Claude Code", "alice", 0); err == nil {
		t.Fatal("reset an engine that is not limited")
	}
	if run, err := s.NextRun(sp); err != nil || run == nil || run.TaskID != task.ID {
		t.Fatal(run, err)
	}
}

func TestNearlyOutStillUsableInPool(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.CreateTask("demo", store.NewTask{Title: "warmup", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	s.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "usage", Utilization: 0.97}})
	if err := s.CancelRun(run.RunID); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "queued", Pool: true, Bot: "demo-dev-1"})
	if got := waiting(t, s, task.ID); got != "马上开始" {
		t.Fatal(got)
	}
	if next, err := s.NextRun(sp); err != nil || next == nil || next.TaskID != task.ID {
		t.Fatal(next, err)
	}
}

func mustInbox(t *testing.T, s *store.Store) []model.InboxItem {
	t.Helper()
	list, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	return list
}

// Reproduce the displayed clock with a synthetic custom engine and no reported reset.
func TestCustomQuotaRetryAt0333(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	c.t = time.Date(2026, 12, 11, 2, 33, 0, 0, time.UTC)
	def := engine.CustomDef{Key: "cage", Command: "echo 'daily capacity reached' >&2; exit 1", QuotaText: "capacity reached"}
	if _, err := s.SaveCustomEngine(def); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Hello(sp, "dev", store.Detected{Engines: []string{"cage"}}, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	bot, err := s.AddBot("demo", "dev", "cage-test", "cage")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "first", Bot: bot.ID}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(err)
	}
	res, err := (engine.Custom{Def: def}).Run(t.Context(), engine.Invocation{Dir: t.TempDir()}, make(chan engine.Event, 8))
	if err != nil || !res.QuotaHit {
		t.Fatal(res, err)
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Quota: res.Quota, Summary: res.Summary}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "second", Bot: bot.ID})
	if err != nil {
		t.Fatal(err)
	}
	reason := waiting(t, s, task.ID)
	for _, part := range []string{"cage", "自定义限额标志", "账号未上报", "11:33 后重试", run.RunID} {
		if !strings.Contains(reason, part) {
			t.Fatal(reason)
		}
	}
	logs, err := s.RunLog(run.RunID, 1)
	if err != nil || len(logs) != 1 || !strings.Contains(logs[0], "daily capacity reached") {
		t.Fatal(logs, err)
	}
}

func TestQuotaResetCard(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	const name = "Claude Code"
	account := func() model.EngineState {
		t.Helper()
		spaces, err := s.Spaces()
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range spaces[0].Engines {
			if e.Name == name {
				return e
			}
		}
		t.Fatal("account missing")
		return model.EngineState{}
	}
	create := func(title string) string {
		t.Helper()
		task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	next := func() *store.RunSpec {
		t.Helper()
		r, err := s.NextRun(sp)
		if err != nil || r == nil {
			t.Fatal(r, err)
		}
		return r
	}
	first := create("first")
	run := next()
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "exhausted", ResetAt: c.t.Add(time.Hour).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	second := create("second")
	for _, id := range []string{first, second} {
		task, err := s.Task(id)
		if err != nil || task.QuotaTarget == nil || task.QuotaTarget.SpaceID != sp || task.QuotaTarget.Name != name {
			t.Fatal(task, err)
		}
	}
	if err := s.DismissInbox("quota:" + sp + ":" + name); err != nil {
		t.Fatal(err)
	}
	if err := s.ResetQuota(sp, "Codex", "alice", 0); err == nil {
		t.Fatal("reset the wrong account")
	}
	if r, err := s.NextRun(sp); r != nil || err != nil {
		t.Fatal(r, err)
	}
	at := c.t.UnixMilli()
	if err := s.ResetQuota(sp, name, "alice", 0); err != nil {
		t.Fatal(err)
	}
	if history, err := s.Runs(first); err != nil || len(history) < 2 || history[1].Summary != "已手动解除限制，重新排队" {
		t.Fatal(history, err)
	}
	if err := s.ResetQuota(sp, name, "alice", 0); err == nil {
		t.Fatal("duplicate reset")
	}
	e := account()
	if e.State != "ok" || e.Until != 0 || len(e.Resets) != 1 || e.Resets[0].User != "alice" || e.Resets[0].At != at {
		t.Fatal(e)
	}
	if task, _ := s.Task(first); task.State != "ready" || task.ParkedReason != "" {
		t.Fatal(task)
	}
	run = next()
	if run.TaskID != first {
		t.Fatal(run)
	}
	if err := s.ResetQuota(sp, name, "bob", e.Resets[0].ID); err == nil {
		t.Fatal("accepted cancellation")
	}
	other := run
	raw := "HTTP 429: daily quota exceeded " + strings.Repeat("z", 600)
	if err := s.FinishRun(sp, other.RunID, store.RunResult{Outcome: "quota", Quota: &engine.QuotaReport{Source: "429", Raw: raw}}); err != nil {
		t.Fatal(err)
	}
	e = account()
	if e.State != "limited" || len(e.Resets) != 1 {
		t.Fatal(e)
	}
	runs, err := s.Runs(other.TaskID)
	if err != nil || runs[0].State != "failed" || !strings.Contains(runs[0].Summary, "HTTP 429") {
		t.Fatal(runs, err)
	}
	logs, err := s.RunLog(other.RunID, 1)
	if err != nil || len(logs) != 1 || !strings.Contains(logs[0], raw) {
		t.Fatal(logs, err)
	}
	found := false
	for _, it := range mustInbox(t, s) {
		if it.Kind == "quota" && strings.Contains(it.Detail, other.RunID) {
			found = true
		}
	}
	if !found {
		t.Fatal("new quota notice missing")
	}
	if r, err := s.NextRun(sp); r != nil || err != nil {
		t.Fatal(r, err)
	}
	if err := s.ResetQuota(sp, name, "alice", 0); err != nil {
		t.Fatal(err)
	}
	retry := next()
	if retry.TaskID != first || retry.RunID == other.RunID {
		t.Fatal(retry)
	}
	if err := s.FinishRun(sp, retry.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if e := account(); e.State != "ok" || len(e.Resets) != 2 || e.Resets[1].CanceledBy != "" {
		t.Fatal(e)
	}
	if _, err := s.TaskAction(first, "cancel"); err != nil {
		t.Fatal(err)
	}
	later := next()
	if later.TaskID != second {
		t.Fatal(later)
	}
	if err := s.FinishRun(sp, later.RunID, store.RunResult{Outcome: "quota", Summary: "later quota"}); err != nil {
		t.Fatal(err)
	}
	if runs, err := s.Runs(second); err != nil || runs[0].State != "suspended" {
		t.Fatal("reset leaked into later run", runs, err)
	}
}

func TestTransientBackoff(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "network", Bot: "demo-dev-1"})
	for i, msg := range []string{"网络断开", "getaddrinfo EAI_AGAIN", "ETIMEDOUT", "进程无响应"} {
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.Attempt != 1 || run.TaskID != task.ID {
			t.Fatalf("retry %d %+v %v", i, run, err)
		}
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: msg}); err != nil {
			t.Fatal(err)
		}
		got, _ := s.Task(task.ID)
		if got.ReworkCount != 0 || got.BotID != task.BotID {
			t.Fatalf("changed task %+v", got)
		}
		spaces, _ := s.Spaces()
		for _, e := range spaces[0].Engines {
			if e.State == "limited" || e.LocalPause {
				t.Fatal(e)
			}
		}
		if i == 3 {
			if got.State != "parked" || got.ParkedReason != msg {
				t.Fatal(got.State, got.ParkedReason)
			}
			break
		}
		delay := 30 * time.Second << i
		log, err := s.RunLog(run.RunID, 10)
		if err != nil || !strings.Contains(strings.Join(log, " "), c.t.Add(delay).In(time.FixedZone("CST", 8*3600)).Format("15:04:05")) {
			t.Fatal(log, err)
		}
		c.add(delay - time.Millisecond)
		if early, err := s.NextRun(sp); early != nil || err != nil {
			t.Fatal(early, err)
		}
		c.add(time.Millisecond)
	}
}

func TestNetworkRecovery(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "reconnect", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "stream disconnected before completion"}); err != nil {
		t.Fatal(err)
	}
	c.add(30 * time.Second)
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.TaskID != task.ID || next.Attempt != run.Attempt {
		t.Fatal(next, err)
	}
	if err := s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.ReworkCount != 0 || got.State != "verifying" {
		t.Fatal(got.State, got.ReworkCount)
	}
}

func TestExplicitEngineFailure(t *testing.T) {
	for msg, source := range map[string]string{"not logged in": "auth", "You've hit your usage limit": "text"} {
		s, _, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		s.CreateTask("demo", store.NewTask{Title: "limit", Bot: "demo-dev-1"})
		run, _ := s.NextRun(sp)
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: msg}); err != nil {
			t.Fatal(err)
		}
		spaces, _ := s.Spaces()
		for _, e := range spaces[0].Engines {
			if e.Name == "Claude Code" && (e.State != "limited" || e.LocalPause || e.LimitSource != source) {
				t.Fatal(e)
			}
		}
	}
}

func TestQuotaChatCardRecovery(t *testing.T) {
	for _, manual := range []bool{false, true} {
		t.Run(fmt.Sprintf("manual=%t", manual), func(t *testing.T) {
			s, c, sp, _ := spaceSetup(t)
			s.AssignSpace("demo", sp)
			task, err := s.CreateTask("demo", store.NewTask{Title: "quota card", Bot: "demo-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			run, err := s.NextRun(sp)
			if err != nil || run == nil {
				t.Fatal(run, err)
			}
			if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "limit"}); err != nil {
				t.Fatal(err)
			}
			card := func() (string, map[string]any) {
				t.Helper()
				messages, err := s.Messages("group:demo")
				if err != nil {
					t.Fatal(err)
				}
				for _, m := range messages {
					q, _ := m.Body["quota"].(map[string]any)
					if q["runId"] == run.RunID {
						return m.ID, q
					}
				}
				t.Fatal("missing quota card")
				return "", nil
			}
			id, q := card()
			if q["botId"] != "demo-dev-1" || q["waitMinutes"] != float64(60) || q["released"] != nil {
				t.Fatal(q)
			}
			if manual {
				err = s.ResetQuota(sp, "Claude Code", "alice", 0)
			} else {
				c.add(61 * time.Minute)
				err = s.Sweep()
			}
			if err != nil {
				t.Fatal(err)
			}
			after, q := card()
			release, _ := q["released"].(map[string]any)
			tasks, _ := release["requeued"].([]any)
			if after != id || release["manual"] != manual || len(tasks) != 1 || tasks[0] != task.ID {
				t.Fatal(after, q)
			}
		})
	}
}
