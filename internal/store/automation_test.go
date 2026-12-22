package store

import (
	"database/sql"
	"slices"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

func TestAutomationMigrationReplay(t *testing.T) {
	var freshSchema []string
	for _, base := range []string{"empty", "previous version"} {
		t.Run(base, func(t *testing.T) {
			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { db.Close() })
			db.SetMaxOpenConns(1)
			if base == "previous version" {
				for _, migration := range migrations {
					if migration == schemaV74 {
						break
					}
					if _, err := db.Exec(migration); err != nil {
						t.Fatal(err)
					}
				}
			}
			for pass := range 2 {
				tx, err := db.Begin()
				if err != nil {
					t.Fatal(err)
				}
				if _, err := tx.Exec(schemaV74); err != nil {
					tx.Rollback()
					t.Fatal(err)
				}
				if err := tx.Commit(); err != nil {
					t.Fatal(err)
				}
				rows, err := db.Query("SELECT sql FROM sqlite_schema WHERE tbl_name IN ('automations','automation_runs') AND sql IS NOT NULL ORDER BY name")
				if err != nil {
					t.Fatal(err)
				}
				var schema []string
				for rows.Next() {
					var ddl string
					if err := rows.Scan(&ddl); err != nil {
						rows.Close()
						t.Fatal(err)
					}
					schema = append(schema, ddl)
				}
				if err := rows.Err(); err != nil {
					t.Fatal(err)
				}
				if len(schema) != 5 {
					t.Fatalf("wanted two tables and three indexes, got %v", schema)
				}
				if base == "empty" && pass == 0 {
					freshSchema = schema
				}
				if !slices.Equal(schema, freshSchema) {
					t.Fatalf("schema after pass %d differs from fresh schema", pass+1)
				}
			}
		})
	}
}

func automationTime(day, hour, minute int) time.Time {
	return time.Date(2026, time.December, day, hour, minute, 0, 0, model.Beijing)
}

func newAutomationStore(t *testing.T) (*Store, *time.Time) {
	t.Helper()
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	now := automationTime(21, 17, 0).UTC()
	s.Now = func() time.Time { return now }
	if _, err := s.CreateProject("demo", "", "example/demo", ""); err != nil {
		t.Fatal(err)
	}
	return s, &now
}

func TestAutomationBuiltins(t *testing.T) {
	s, now := newAutomationStore(t)
	if enabled, err := s.AutomationEnabled("demo", model.AutomationRetroWeekly); !enabled || err != nil {
		t.Fatalf("missing retro enabled = %t, error = %v", enabled, err)
	}
	for range 2 {
		if err := s.EnsureBuiltinAutomations("demo"); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := s.db.QueryRow("SELECT count(*) FROM automations WHERE project_id='demo'").Scan(&count); err != nil || count != 2 {
		t.Fatalf("builtin row count = %d, error = %v", count, err)
	}
	items, err := s.ListAutomations("demo")
	if err != nil || len(items) != 2 {
		t.Fatalf("builtins = %+v, error = %v", items, err)
	}
	daily, retro := items[0], items[1]
	if daily.BuiltinKey != model.AutomationDailyReport || daily.Name != "每日进度汇报" || daily.Kind != model.AutomationPMPrompt ||
		!daily.Enabled || daily.Target != "pm" || daily.ScheduleText() != "每天 18:00" || daily.NextRunAt != automationTime(21, 18, 0).UnixMilli() {
		t.Fatalf("daily report = %+v", daily)
	}
	if retro.BuiltinKey != model.AutomationRetroWeekly || !retro.Enabled || retro.NextRunAt != 0 {
		t.Fatalf("weekly retro = %+v", retro)
	}
	if _, err := s.UpdateAutomation("demo", retro.ID, UpdateAutomationInput{Name: &daily.Name}); err == nil {
		t.Fatal("renamed built-in retro")
	}
	off := false
	if _, err := s.UpdateAutomation("demo", retro.ID, UpdateAutomationInput{Enabled: &off}); err != nil {
		t.Fatal(err)
	}
	if err := s.EnsureBuiltinAutomations("demo"); err != nil {
		t.Fatal(err)
	}
	if enabled, err := s.AutomationEnabled("demo", model.AutomationRetroWeekly); enabled || err != nil {
		t.Fatalf("disabled retro enabled = %t, error = %v", enabled, err)
	}
	if err := s.DeleteAutomation("demo", daily.ID); err == nil {
		t.Fatal("deleted built-in daily report")
	}

	if _, err := s.CreateProject("unopened", "", "example/unopened", ""); err != nil {
		t.Fatal(err)
	}
	if jobs, err := s.DueAutomations(*now); err != nil || len(jobs) != 0 {
		t.Fatalf("before due = %+v, error = %v", jobs, err)
	}
	*now = automationTime(21, 18, 0).Add(5 * time.Second)
	jobs, err := s.DueAutomations(*now)
	if err != nil || len(jobs) != 2 || jobs[0].Automation.ProjectID == jobs[1].Automation.ProjectID {
		t.Fatalf("due projects = %+v, error = %v", jobs, err)
	}
	for _, job := range jobs {
		if job.Run.DueAt != automationTime(21, 18, 0).UnixMilli() || job.Run.State != model.AutomationRunRunning ||
			job.Automation.NextRunAt != automationTime(22, 18, 0).UnixMilli() {
			t.Fatalf("due job = %+v", job)
		}
	}
	if jobs, err := s.DueAutomations(*now); err != nil || len(jobs) != 0 {
		t.Fatalf("repeated due = %+v, error = %v", jobs, err)
	}

	// Force the scheduler to encounter the already claimed occurrence.
	if _, err := s.db.Exec("UPDATE automations SET next_run_at=? WHERE id=?", jobs[0].Run.DueAt, jobs[0].Automation.ID); err != nil {
		t.Fatal(err)
	}
	if jobs, err := s.DueAutomations(*now); err != nil || len(jobs) != 0 {
		t.Fatalf("claimed occurrence returned again: %+v, error = %v", jobs, err)
	}
	*now = automationTime(25, 19, 0)
	jobs, err = s.DueAutomations(*now)
	if err != nil || len(jobs) != 2 {
		t.Fatalf("catch-up jobs = %+v, error = %v", jobs, err)
	}
	for _, job := range jobs {
		if job.Run.DueAt != automationTime(22, 18, 0).UnixMilli() || job.Automation.NextRunAt != automationTime(26, 18, 0).UnixMilli() {
			t.Fatalf("catch-up job = %+v", job)
		}
	}
}

func TestAutomationEnableAndReschedule(t *testing.T) {
	s, now := newAutomationStore(t)
	items, err := s.ListAutomations("demo")
	if err != nil || len(items) != 2 {
		t.Fatalf("builtins = %+v, error = %v", items, err)
	}
	id := items[0].ID
	off, on := false, true
	if a, err := s.UpdateAutomation("demo", id, UpdateAutomationInput{Enabled: &off}); err != nil || a.Enabled || a.NextRunAt != 0 {
		t.Fatalf("disabled = %+v, error = %v", a, err)
	}
	*now = automationTime(23, 18, 30)
	if jobs, err := s.DueAutomations(*now); err != nil || len(jobs) != 0 {
		t.Fatalf("due while disabled = %+v, error = %v", jobs, err)
	}
	if a, err := s.UpdateAutomation("demo", id, UpdateAutomationInput{Enabled: &on}); err != nil || !a.Enabled ||
		a.NextRunAt != automationTime(24, 18, 0).UnixMilli() {
		t.Fatalf("re-enabled = %+v, error = %v", a, err)
	}
	schedule := model.AutomationSchedule{Kind: "daily", At: "19:00"}
	if a, err := s.UpdateAutomation("demo", id, UpdateAutomationInput{Schedule: &schedule}); err != nil ||
		a.NextRunAt != automationTime(23, 19, 0).UnixMilli() {
		t.Fatalf("rescheduled = %+v, error = %v", a, err)
	}
	if jobs, err := s.DueAutomations(*now); err != nil || len(jobs) != 0 {
		t.Fatalf("due immediately after edit = %+v, error = %v", jobs, err)
	}
}

func TestAutomationScheduleValidation(t *testing.T) {
	s, _ := newAutomationStore(t)
	for _, tc := range []struct {
		schedule       model.AutomationSchedule
		field, allowed string
	}{
		{model.AutomationSchedule{Kind: "interval", Minutes: 29}, "schedule.minutes", "30–10080"},
		{model.AutomationSchedule{Kind: "interval", Minutes: 10081}, "schedule.minutes", "30–10080"},
		{model.AutomationSchedule{Kind: "daily", At: "9:00"}, "schedule.at", "00:00–23:59"},
		{model.AutomationSchedule{Kind: "daily", At: "24:00"}, "schedule.at", "00:00–23:59"},
		{model.AutomationSchedule{Kind: "weekly", At: "10:00"}, "schedule.weekdays", "1–7"},
		{model.AutomationSchedule{Kind: "weekly", At: "10:00", Weekdays: []int{8}}, "schedule.weekdays", "1–7"},
	} {
		input := CreateAutomationInput{Name: "测试", Schedule: tc.schedule, Prompt: "看进度"}
		_, err := s.CreateAutomation("demo", input, "user", "user", "")
		if err == nil || !strings.Contains(err.Error(), tc.field) || !strings.Contains(err.Error(), tc.allowed) {
			t.Errorf("schedule %+v: error = %v", tc.schedule, err)
		}
	}
	var count int
	if err := s.db.QueryRow("SELECT count(*) FROM automations").Scan(&count); err != nil || count != 0 {
		t.Fatalf("rows after invalid creation = %d, error = %v", count, err)
	}
}

func TestAutomationScheduleNextAndText(t *testing.T) {
	for _, tc := range []struct {
		schedule    model.AutomationSchedule
		after, next time.Time
		text        string
	}{
		{model.AutomationSchedule{Kind: "daily", At: "18:00"}, automationTime(21, 18, 0), automationTime(22, 18, 0), "每天 18:00"},
		{model.AutomationSchedule{Kind: "weekly", At: "10:00", Weekdays: []int{3, 1}}, automationTime(21, 10, 0), automationTime(23, 10, 0), "每周一、三 10:00"},
		{model.AutomationSchedule{Kind: "weekly", At: "10:00", Weekdays: []int{7}}, automationTime(27, 10, 0), automationTime(34, 10, 0), "每周日 10:00"},
		{model.AutomationSchedule{Kind: "interval", Minutes: 120}, automationTime(21, 23, 0), automationTime(22, 1, 0), "每 2 小时"},
		{model.AutomationSchedule{Kind: "interval", Minutes: 45}, automationTime(21, 23, 30), automationTime(22, 0, 15), "每 45 分钟"},
	} {
		got := tc.schedule.Next(tc.after.UTC())
		if !got.Equal(tc.next) || got.Location() != model.Beijing || tc.schedule.ScheduleText() != tc.text {
			t.Errorf("%+v after %v = %v, text %q, want %v, %q", tc.schedule, tc.after, got, tc.schedule.ScheduleText(), tc.next, tc.text)
		}
	}
}

func TestAutomationRunLifecycle(t *testing.T) {
	s, now := newAutomationStore(t)
	a, err := s.CreateAutomation("demo", CreateAutomationInput{
		Name: "检查进度", Schedule: model.AutomationSchedule{Kind: "interval", Minutes: 30}, Prompt: "看进度", Target: "group",
	}, "PM", "pm", "m42")
	if err != nil {
		t.Fatal(err)
	}
	persisted, err := s.GetAutomation("demo", a.ID)
	if err != nil || persisted.Source != "pm" || persisted.CreatedBy != "PM" || persisted.SourceMsg != "m42" ||
		persisted.Target != "group" || persisted.NextRunAt != automationTime(21, 17, 30).UnixMilli() {
		t.Fatalf("created automation = %+v, error = %v", persisted, err)
	}
	*now = automationTime(21, 17, 30)
	jobs, err := s.DueAutomations(*now)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("due = %+v, error = %v", jobs, err)
	}
	first := jobs[0].Run
	*now = now.Add(time.Minute)
	if err := s.FinishAutomationRun(first.ID, model.AutomationRunDone, "", "m43"); err != nil {
		t.Fatal(err)
	}
	completed, err := s.GetAutomation("demo", a.ID)
	if err != nil || completed.LastStatus != "ok" || completed.LastRunAt != first.Started {
		t.Fatalf("completed automation = %+v, error = %v", completed, err)
	}
	*now = automationTime(22, 16, 0)
	if jobs, err = s.DueAutomations(*now); err != nil {
		t.Fatal(err)
	}
	var stale model.AutomationRun
	for _, job := range jobs {
		if job.Automation.ID == a.ID {
			stale = job.Run
		}
	}
	if stale.ID == "" {
		t.Fatal("second run missing")
	}
	*now = now.Add(30 * time.Minute)
	if err := s.FailStaleAutomationRuns(); err != nil {
		t.Fatal(err)
	}
	if runs, err := s.AutomationRuns(a.ID, 1); err != nil || len(runs) != 1 || runs[0].State != model.AutomationRunRunning {
		t.Fatalf("runs at 30 minutes = %+v, error = %v", runs, err)
	}
	*now = now.Add(time.Millisecond)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	// A late completion cannot replace a stale failure.
	if err := s.FinishAutomationRun(stale.ID, model.AutomationRunDone, "", "late"); err != nil {
		t.Fatal(err)
	}
	runs, err := s.AutomationRuns(a.ID, 20)
	if err != nil || len(runs) != 2 || runs[0].ID != stale.ID || runs[0].State != model.AutomationRunFailed ||
		runs[0].Error != "服务重启，运行中断" || runs[0].Ended != now.UnixMilli() ||
		runs[1].State != model.AutomationRunDone || runs[1].MessageID != "m43" {
		t.Fatalf("run history = %+v, error = %v", runs, err)
	}
	failed, err := s.GetAutomation("demo", a.ID)
	if err != nil || failed.LastStatus != model.AutomationRunFailed || failed.LastError != runs[0].Error || failed.LastRunAt != stale.Started {
		t.Fatalf("stale automation = %+v, error = %v", failed, err)
	}
	if err := s.DeleteAutomation("demo", a.ID); err != nil {
		t.Fatal(err)
	}
	if runs, err := s.AutomationRuns(a.ID, 20); err != nil || len(runs) != 0 {
		t.Fatalf("runs after deletion = %+v, error = %v", runs, err)
	}
}
