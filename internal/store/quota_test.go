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
		for _, part := range []string{"My VPS", "Claude Code", "引擎报告", "team-1", "5 小时窗口", "剩余 0% / 上限 100%", run.RunID, "12:15", "重置"} {
			if !strings.Contains(reason, part) {
				t.Fatalf("missing %q in %s", part, reason)
			}
		}
		if strings.Contains(reason, raw) {
			t.Fatal("raw error leaked into queue")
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
		for _, part := range []string{"窗口未上报", "剩余 未知", "上限 未知", "本地规则", "13:00", "重试"} {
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
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "not logged in"}); err != nil {
			t.Fatal(err)
		}
	}
	reason := waiting(t, s, task.ID)
	if strings.Contains(reason, "额度") || !strings.Contains(reason, "本地暂停") || !strings.Contains(reason, "12:30") {
		t.Fatal(reason)
	}
	for _, it := range mustInbox(t, s) {
		if it.Kind == "quota" {
			t.Fatal(it)
		}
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
	for _, part := range []string{"cage", "自定义限额标志", "账号未上报", "03:33 UTC 后重试", run.RunID} {
		if !strings.Contains(reason, part) {
			t.Fatal(reason)
		}
	}
	logs, err := s.RunLog(run.RunID, 1)
	if err != nil || len(logs) != 1 || !strings.Contains(logs[0], "daily capacity reached") {
		t.Fatal(logs, err)
	}
}
