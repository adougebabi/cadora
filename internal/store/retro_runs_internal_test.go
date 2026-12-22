package store

import (
	"testing"
	"time"

	"cadora/internal/model"
)

func TestWeekStart(t *testing.T) {
	loc := time.UTC
	for now, want := range map[time.Time]time.Time{
		time.Date(2026, 12, 14, 9, 0, 0, 0, loc):  time.Date(2026, 12, 14, 9, 0, 0, 0, loc), // Monday 09:00 sharp
		time.Date(2026, 12, 14, 8, 59, 0, 0, loc): time.Date(2026, 12, 7, 9, 0, 0, 0, loc),  // just before: last week's
		time.Date(2026, 12, 17, 15, 0, 0, 0, loc): time.Date(2026, 12, 14, 9, 0, 0, 0, loc), // Thursday
	} {
		if got := weekStart(now); !got.Equal(want) {
			t.Errorf("weekStart(%v) = %v, want %v", now, got, want)
		}
	}
}

func dueOf(t *testing.T, s *Store, kind string) []RetroJob {
	t.Helper()
	jobs, err := s.DueRetros()
	if err != nil {
		t.Fatal(err)
	}
	var out []RetroJob
	for _, j := range jobs {
		if j.Kind == kind {
			out = append(out, j)
		}
	}
	return out
}

// The weekly retrospective is due once per week from Monday 09:00 and covers the week before; a rule the
// person approved recently comes with it.
func TestDueWeeklyOncePerWeek(t *testing.T) {
	f := newRetroFix(t)            // the clock stands on Thursday 2026-12-10 12:00
	f.task("上周的任务", nil, nil, -96) // Sunday 12-06: inside 11-30 09:00 .. 12-07 09:00
	f.exec(`INSERT INTO knowledge_proposals(id,project_id,path,content,reason,state,created,reviewed)
		VALUES('K-x1','demo','.cadora/rules/shared-ui.md','# x','改共用组件要两端截图','approved',?,?)`, f.at(-100), f.at(-90))

	w := dueOf(t, f.s, RetroWeekly)
	if len(w) != 1 || w[0].Key != "2026-12-07" || w[0].Digest.Totals.Tasks != 1 || len(w[0].Rules) != 1 || w[0].Previous == nil {
		t.Fatalf("weekly = %+v", w)
	}
	if again := dueOf(t, f.s, RetroWeekly); len(again) != 0 {
		t.Fatalf("claimed twice: %+v", again)
	}
	f.now = f.now.AddDate(0, 0, 4) // Monday 2026-12-14 12:00
	f.s.Now = func() time.Time { return f.now }
	if w := dueOf(t, f.s, RetroWeekly); len(w) != 1 || w[0].Key != "2026-12-14" {
		t.Fatalf("next week = %+v", w)
	}
}

func TestWeeklyAutomationToggleLeavesOtherRetrosDue(t *testing.T) {
	f := newRetroFix(t)
	f.s.Now = func() time.Time { return f.now }
	task := f.task("反复打回的任务", nil, nil, -5)
	for i := 0; i < RetroReworkHot; i++ {
		f.back(task, "被你打回，请重新检查", -4+i)
	}
	for i, fingerprint := range []string{"f1", "f2", "f3", "f4"} {
		at := f.at(-24 * (i + 1))
		f.exec(`INSERT INTO patrol_anomalies(fingerprint,kind,project_id,first_seen,last_seen) VALUES(?,?,?,?,?)`,
			fingerprint, AnomalyIdleQueue, "demo", at, at)
	}
	items, err := f.s.ListAutomations("demo")
	if err != nil {
		t.Fatal(err)
	}
	var weeklyID string
	for _, item := range items {
		if item.BuiltinKey == model.AutomationRetroWeekly {
			weeklyID = item.ID
		}
	}
	setEnabled := func(enabled bool) {
		t.Helper()
		if _, err := f.s.UpdateAutomation("demo", weeklyID, UpdateAutomationInput{Enabled: &enabled}); err != nil {
			t.Fatal(err)
		}
	}
	setEnabled(false)
	jobs, err := f.s.DueRetros()
	if err != nil || len(jobs) != 2 || jobs[0].Kind != RetroHotspotRun || jobs[1].Kind != RetroSignalRun {
		t.Fatalf("disabled weekly: jobs = %+v, %v", jobs, err)
	}

	if _, err := f.s.SaveSettings("demo", []byte(`{"retroWindows":[{"start":"00:30","end":"08:30"}]}`)); err != nil {
		t.Fatal(err)
	}
	setEnabled(true)
	if w := dueOf(t, f.s, RetroWeekly); len(w) != 0 {
		t.Fatalf("weekly ran outside the review hours: %+v", w)
	}
	f.now = f.now.Add(5 * time.Hour)
	if w := dueOf(t, f.s, RetroWeekly); len(w) != 1 || w[0].Key != "2026-12-07" {
		t.Fatalf("weekly did not resume during the review hours: %+v", w)
	}
}

// A hotspot is claimed once; more trouble on it later is looked at again, at most once an hour.
func TestDueHotspotOnceAndAgainWhenItGrows(t *testing.T) {
	f := newRetroFix(t)
	id := f.task("头像动效", nil, []string{"web/src/components/bot/avatar.tsx"}, -5)
	for i := 0; i < RetroReworkHot; i++ {
		f.back(id, "被你打回（第 1 次），请重新检查", -4+i)
	}
	h := dueOf(t, f.s, RetroHotspotRun)
	if len(h) != 1 || h[0].Issue.Subject != id || h[0].Key != "task:"+id+":1" {
		t.Fatalf("hotspot = %+v", h)
	}
	if again := dueOf(t, f.s, RetroHotspotRun); len(again) != 0 {
		t.Fatalf("claimed twice: %+v", again)
	}
	for i := 0; i < RetroReworkHot; i++ {
		f.back(id, "被你打回，请重新检查", -1)
	}
	if soon := dueOf(t, f.s, RetroHotspotRun); len(soon) != 0 {
		t.Fatalf("within the hour: %+v", soon)
	}
	f.now = f.now.Add(RetroHotGap)
	f.s.Now = func() time.Time { return f.now }
	if later := dueOf(t, f.s, RetroHotspotRun); len(later) != 1 || later[0].Key != "task:"+id+":2" {
		t.Fatalf("grown hotspot = %+v", later)
	}
}

// After a hotspot retrospective, work on its files or tasks is held until the person answers "continue";
// "stop" keeps holding it, and the hold ends on its own after RetroGateTTL.
func TestRetroHold(t *testing.T) {
	f := newRetroFix(t)
	av := "web/src/components/bot/avatar.tsx"
	ids := []string{
		f.task("头像 A", nil, []string{av}, -9),
		f.task("头像 B 修复", nil, []string{av}, -6),
		f.task("头像 C 补回", nil, []string{av}, -3),
	}
	h := dueOf(t, f.s, RetroHotspotRun)
	if len(h) != 1 || h[0].Issue.Kind != RetroHotspot {
		t.Fatalf("hotspot = %+v", h)
	}
	hold := func(areas []string, task string) *RetroHold {
		t.Helper()
		got, err := f.s.RetroHoldFor("demo", areas, task)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if hold([]string{"web/src/components/bot"}, "") == nil || hold(nil, ids[1]) == nil {
		t.Fatal("before the card, the directory and the tasks are held")
	}
	if hold([]string{"web/src/pages"}, "T-99") != nil {
		t.Fatal("other work is not held")
	}
	dec, err := f.s.OpenRetroDecision(&h[0])
	if err != nil {
		t.Fatal(err)
	}
	if got := hold([]string{av}, ""); got == nil || got.DecisionID != dec || got.Stopped {
		t.Fatalf("open card holds: %+v", got)
	}
	f.exec("UPDATE decisions SET state='answered', choice=? WHERE id=?", RetroOptStop, dec)
	if got := hold([]string{av}, ""); got == nil || !got.Stopped {
		t.Fatalf("stop keeps holding: %+v", got)
	}
	f.exec("UPDATE decisions SET choice=? WHERE id=?", RetroOptContinue, dec)
	if got := hold([]string{av}, ""); got != nil {
		t.Fatalf("continue releases: %+v", got)
	}
	f.exec("UPDATE decisions SET choice=? WHERE id=?", RetroOptStop, dec)
	f.now = f.now.Add(RetroGateTTL + time.Hour)
	f.s.Now = func() time.Time { return f.now }
	if got := hold([]string{av}, ""); got != nil {
		t.Fatalf("expired: %+v", got)
	}
}

// With review hours set, the weekly retrospective and the metric patrol wait for them; hotspots do not.
func TestDueRetrosWaitForReviewHours(t *testing.T) {
	f := newRetroFix(t) // Thursday 2026-12-10 12:00 UTC = 20:00 北京时间
	f.task("上周的任务", nil, nil, -96)
	if _, err := f.s.SaveSettings("demo", []byte(`{"retroWindows":[{"start":"00:30","end":"08:30"}]}`)); err != nil {
		t.Fatal(err)
	}
	if w := dueOf(t, f.s, RetroWeekly); len(w) != 0 {
		t.Fatalf("weekly ran outside the review hours: %+v", w)
	}
	f.now = f.now.Add(5 * time.Hour) // 01:00 北京时间
	f.s.Now = func() time.Time { return f.now }
	if w := dueOf(t, f.s, RetroWeekly); len(w) != 1 || w[0].Key != "2026-12-07" {
		t.Fatalf("weekly inside the review hours = %+v", w)
	}
	for _, bad := range []string{`{"retroWindows":[{"start":"24:00","end":"08:30"}]}`, `{"retroWindows":[{"start":"1:00","end":"08:30"}]}`} {
		if _, err := f.s.SaveSettings("demo", []byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}
