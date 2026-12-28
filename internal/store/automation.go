package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/model"
)

const dailyReportPrompt = "用 project_status、list_tasks 看今天合并了什么、卡在哪里、明天先做什么，三到五句；今天没有进展就只回复 SKIP"

const automationCols = `id,project_id,builtin_key,name,kind,schedule,prompt,target,enabled,
	created_by,source,source_msg,created,updated,next_run_at,last_run_at,last_status,last_error`

type CreateAutomationInput struct {
	Name     string
	Schedule model.AutomationSchedule
	Prompt   string
	Target   string
	Enabled  *bool
}

type UpdateAutomationInput struct {
	Name     *string
	Schedule *model.AutomationSchedule
	Prompt   *string
	Target   *string
	Enabled  *bool
}

type AutomationJob struct {
	Automation model.Automation
	Run        model.AutomationRun
}

func scanAutomation(row interface{ Scan(...any) error }) (model.Automation, error) {
	var a model.Automation
	var schedule string
	err := row.Scan(&a.ID, &a.ProjectID, &a.BuiltinKey, &a.Name, &a.Kind, &schedule, &a.Prompt, &a.Target,
		&a.Enabled, &a.CreatedBy, &a.Source, &a.SourceMsg, &a.CreatedAt, &a.UpdatedAt, &a.NextRunAt,
		&a.LastRunAt, &a.LastStatus, &a.LastError)
	if err != nil {
		return a, err
	}
	if err := json.Unmarshal([]byte(schedule), &a.Schedule); err != nil {
		return a, fmt.Errorf("读取自动化 %s 的 schedule: %w", a.ID, err)
	}
	return a, nil
}

func scanAutomations(rows *sql.Rows) ([]model.Automation, error) {
	defer rows.Close()
	out := []model.Automation{}
	for rows.Next() {
		a, err := scanAutomation(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func getAutomation(db interface{ QueryRow(string, ...any) *sql.Row }, projectID, id string) (model.Automation, error) {
	a, err := scanAutomation(db.QueryRow("SELECT "+automationCols+" FROM automations WHERE project_id=? AND id=?", projectID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return a, notFound("automation", id)
	}
	return a, err
}

var errNoAutomationChanges = errors.New("no automation changes")

// Roll back empty polling transactions so they don't publish change events.
func (s *Store) writeAutomation(fn func(*sql.Tx) error) error {
	err := s.write([]string{TopicAutomations}, fn)
	if errors.Is(err, errNoAutomationChanges) {
		return nil
	}
	return err
}

func (s *Store) EnsureBuiltinAutomations(projectID string) error {
	if projectID == "" {
		return notFound("project", projectID)
	}
	return s.ensureBuiltinAutomations(projectID, s.Now())
}

// An empty projectID selects every project, including projects whose automation page was never opened.
func (s *Store) ensureBuiltinAutomations(projectID string, now time.Time) error {
	daily := model.AutomationSchedule{Kind: "daily", At: "18:00"}
	return s.writeAutomation(func(tx *sql.Tx) error {
		result, err := tx.Exec(`WITH builtin(key,name,kind,schedule,prompt,next_run_at) AS (
			VALUES (?, '每日进度汇报', ?, ?, ?, ?), (?, '每周复盘', ?, '{}', '', 0)
		)
		INSERT OR IGNORE INTO automations(id,project_id,builtin_key,name,kind,schedule,prompt,source,created,updated,next_run_at)
		SELECT 'AU-' || lower(hex(randomblob(16))), p.id, b.key,b.name,b.kind,b.schedule,b.prompt,'builtin',?,?,b.next_run_at
		FROM projects p CROSS JOIN builtin b
		WHERE (?='' OR p.id=?) AND p.`+realProject+` AND NOT EXISTS (
			SELECT 1 FROM automations a WHERE a.project_id=p.id AND a.builtin_key=b.key AND a.builtin_key<>''
		)`,
			model.AutomationDailyReport, model.AutomationPMPrompt, encodeJSON(daily), dailyReportPrompt, daily.Next(now).UnixMilli(),
			model.AutomationRetroWeekly, model.AutomationRetroWeekly, now.UnixMilli(), now.UnixMilli(), projectID, projectID)
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err == nil && n == 0 {
			return errNoAutomationChanges
		}
		return err
	})
}

func (s *Store) ListAutomations(projectID string) ([]model.Automation, error) {
	if err := s.EnsureBuiltinAutomations(projectID); err != nil {
		return nil, err
	}
	return s.ListStoredAutomations(projectID)
}

// ListStoredAutomations reads the project automations without initializing built-ins.
func (s *Store) ListStoredAutomations(projectID string) ([]model.Automation, error) {
	rows, err := s.db.Query("SELECT "+automationCols+" FROM automations WHERE project_id=? ORDER BY builtin_key='', created, builtin_key, id", projectID)
	if err != nil {
		return nil, err
	}
	return scanAutomations(rows)
}

func (s *Store) GetAutomation(projectID, id string) (*model.Automation, error) {
	a, err := getAutomation(s.db, projectID, id)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func validateAutomation(a *model.Automation) error {
	a.Name = strings.TrimSpace(a.Name)
	if n := utf8.RuneCountInString(a.Name); n < 1 || n > 20 {
		return fail(400, "INVALID", "name 必须为 1–20 个字符")
	}
	if strings.TrimSpace(a.Prompt) == "" || utf8.RuneCountInString(a.Prompt) > 2000 {
		return fail(400, "INVALID", "prompt 必须为 1–2000 个字符，且不能全为空白")
	}
	if a.Target != "pm" && a.Target != "group" {
		return fail(400, "INVALID", "target 必须为 pm 或 group")
	}
	if err := a.Schedule.Validate(); err != nil {
		return fail(400, "INVALID", "%s", err)
	}

	// Canonicalize the schedule so resubmitting an equivalent schedule keeps its next run.
	switch a.Schedule.Kind {
	case "daily":
		a.Schedule.Weekdays = nil
		a.Schedule.Minutes = 0
	case "weekly":
		a.Schedule.Weekdays = slices.Clone(a.Schedule.Weekdays)
		slices.Sort(a.Schedule.Weekdays)
		a.Schedule.Weekdays = slices.Compact(a.Schedule.Weekdays)
		a.Schedule.Minutes = 0
	case "interval":
		a.Schedule.At = ""
		a.Schedule.Weekdays = nil
	}
	return nil
}

func (s *Store) CreateAutomation(projectID string, in CreateAutomationInput, by, source, sourceMsg string) (*model.Automation, error) {
	a := model.Automation{
		ID: "AU-" + rand.Text(), ProjectID: projectID, Name: in.Name, Kind: model.AutomationPMPrompt,
		Schedule: in.Schedule, Prompt: in.Prompt, Target: in.Target, Enabled: in.Enabled == nil || *in.Enabled,
		CreatedBy: by, Source: source, SourceMsg: sourceMsg,
	}
	if a.Target == "" {
		a.Target = "pm"
	}
	if a.Source == "" {
		a.Source = "user"
	}
	if a.Source != "user" && a.Source != "pm" {
		return nil, fail(400, "INVALID", "source 必须为 user 或 pm")
	}
	if err := validateAutomation(&a); err != nil {
		return nil, err
	}
	err := s.writeAutomation(func(tx *sql.Tx) error {
		var exists bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)", projectID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return notFound("project", projectID)
		}
		now := s.Now()
		a.CreatedAt, a.UpdatedAt = now.UnixMilli(), now.UnixMilli()
		if a.Enabled {
			a.NextRunAt = a.Schedule.Next(now).UnixMilli()
		}
		_, err := tx.Exec(`INSERT INTO automations(id,project_id,name,kind,schedule,prompt,target,enabled,created_by,source,
			source_msg,created,updated,next_run_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			a.ID, a.ProjectID, a.Name, a.Kind, encodeJSON(a.Schedule), a.Prompt, a.Target, a.Enabled, a.CreatedBy,
			a.Source, a.SourceMsg, a.CreatedAt, a.UpdatedAt, a.NextRunAt)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (s *Store) UpdateAutomation(projectID, id string, in UpdateAutomationInput) (*model.Automation, error) {
	var a model.Automation
	err := s.writeAutomation(func(tx *sql.Tx) error {
		var err error
		a, err = getAutomation(tx, projectID, id)
		if err != nil {
			return err
		}
		wasEnabled, oldSchedule := a.Enabled, encodeJSON(a.Schedule)
		if in.Enabled != nil {
			a.Enabled = *in.Enabled
		}
		if a.BuiltinKey == model.AutomationRetroWeekly {
			if in.Name != nil || in.Prompt != nil || in.Target != nil || in.Schedule != nil {
				return fail(400, "INVALID", "内置每周复盘只允许修改 enabled")
			}
		} else {
			if in.Name != nil {
				a.Name = *in.Name
			}
			if in.Prompt != nil {
				a.Prompt = *in.Prompt
			}
			if in.Target != nil {
				a.Target = *in.Target
			}
			if in.Schedule != nil {
				a.Schedule = *in.Schedule
			}
			if err := validateAutomation(&a); err != nil {
				return err
			}
		}
		now := s.Now()
		schedule := encodeJSON(a.Schedule)
		switch {
		case !a.Enabled || a.Kind == model.AutomationRetroWeekly:
			a.NextRunAt = 0
		case !wasEnabled || oldSchedule != schedule:
			a.NextRunAt = a.Schedule.Next(now).UnixMilli()
		}
		a.UpdatedAt = now.UnixMilli()
		_, err = tx.Exec("UPDATE automations SET name=?,schedule=?,prompt=?,target=?,enabled=?,updated=?,next_run_at=? WHERE id=?",
			a.Name, schedule, a.Prompt, a.Target, a.Enabled, a.UpdatedAt, a.NextRunAt, a.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (s *Store) DeleteAutomation(projectID, id string) error {
	return s.writeAutomation(func(tx *sql.Tx) error {
		a, err := getAutomation(tx, projectID, id)
		if err != nil {
			return err
		}
		if a.BuiltinKey != "" {
			return fail(400, "INVALID", "内置自动化不能删除，可以停用")
		}
		_, err = tx.Exec("DELETE FROM automations WHERE id=?", id)
		return err
	})
}

func (s *Store) AutomationRuns(id string, limit int) ([]model.AutomationRun, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := s.db.Query(`SELECT id,automation_id,project_id,due_at,started,ended,state,error,message_id
		FROM automation_runs WHERE automation_id=? ORDER BY due_at DESC LIMIT ?`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.AutomationRun{}
	for rows.Next() {
		var r model.AutomationRun
		if err := rows.Scan(&r.ID, &r.AutomationID, &r.ProjectID, &r.DueAt, &r.Started, &r.Ended, &r.State, &r.Error, &r.MessageID); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) AutomationEnabled(projectID, builtinKey string) (bool, error) {
	var enabled bool
	err := s.db.QueryRow("SELECT enabled FROM automations WHERE project_id=? AND builtin_key=? AND builtin_key<>''",
		projectID, builtinKey).Scan(&enabled)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	return enabled, err
}

func (s *Store) DueAutomations(now time.Time) ([]AutomationJob, error) {
	if err := s.ensureBuiltinAutomations("", now); err != nil {
		return nil, err
	}
	var jobs []AutomationJob
	err := s.writeAutomation(func(tx *sql.Tx) error {
		rows, err := tx.Query("SELECT "+automationCols+` FROM automations
			WHERE enabled=1 AND kind=? AND next_run_at>0 AND next_run_at<=? ORDER BY next_run_at,id`,
			model.AutomationPMPrompt, now.UnixMilli())
		if err != nil {
			return err
		}
		due, err := scanAutomations(rows)
		if err != nil {
			return err
		}
		if len(due) == 0 {
			return errNoAutomationChanges
		}
		for _, a := range due {
			next := a.Schedule.Next(now)
			if next.IsZero() {
				return fmt.Errorf("自动化 %s 的 schedule 无效: %w", a.ID, a.Schedule.Validate())
			}
			run := model.AutomationRun{
				ID: "AR-" + rand.Text(), AutomationID: a.ID, ProjectID: a.ProjectID,
				DueAt: a.NextRunAt, Started: now.UnixMilli(), State: model.AutomationRunRunning,
			}
			result, err := tx.Exec(`INSERT INTO automation_runs(id,automation_id,project_id,due_at,started,state)
				VALUES(?,?,?,?,?,?) ON CONFLICT(automation_id,due_at) DO NOTHING`,
				run.ID, run.AutomationID, run.ProjectID, run.DueAt, run.Started, run.State)
			if err != nil {
				return err
			}
			claimed, err := result.RowsAffected()
			if err != nil {
				return err
			}
			// Move past missed occurrences, including an occurrence already claimed.
			a.NextRunAt = next.UnixMilli()
			if _, err := tx.Exec("UPDATE automations SET next_run_at=? WHERE id=?", a.NextRunAt, a.ID); err != nil {
				return err
			}
			if claimed != 0 {
				jobs = append(jobs, AutomationJob{Automation: a, Run: run})
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return jobs, nil
}

func (s *Store) FinishAutomationRun(runID, state, errText, messageID string) error {
	switch state {
	case model.AutomationRunDone, model.AutomationRunFailed, model.AutomationRunSkipped:
	default:
		return fail(400, "INVALID", "state 必须为 done、failed 或 skipped")
	}
	return s.writeAutomation(func(tx *sql.Tx) error {
		var id string
		var started int64
		err := tx.QueryRow(`UPDATE automation_runs SET state=?,error=?,message_id=?,ended=? WHERE id=? AND state=?
			RETURNING automation_id,started`, state, errText, messageID, s.now(), runID, model.AutomationRunRunning).Scan(&id, &started)
		if errors.Is(err, sql.ErrNoRows) {
			return errNoAutomationChanges
		}
		if err != nil {
			return err
		}
		return recordAutomationResult(tx, id, started, state, errText)
	})
}

func recordAutomationResult(tx *sql.Tx, id string, started int64, state, errText string) error {
	status := state
	if state == model.AutomationRunDone {
		status = "ok"
	}
	// A late result must not overwrite the summary of a more recently started run.
	_, err := tx.Exec("UPDATE automations SET last_run_at=?,last_status=?,last_error=? WHERE id=? AND last_run_at<=?",
		started, status, errText, id, started)
	return err
}

func (s *Store) FailStaleAutomationRuns() error {
	const staleError = "服务重启，运行中断"
	return s.writeAutomation(func(tx *sql.Tx) error {
		now := s.Now()
		rows, err := tx.Query(`UPDATE automation_runs SET state=?,error=?,ended=? WHERE state=? AND started<?
			RETURNING automation_id,started`, model.AutomationRunFailed, staleError, now.UnixMilli(),
			model.AutomationRunRunning, now.Add(-30*time.Minute).UnixMilli())
		if err != nil {
			return err
		}
		var stale []model.AutomationRun
		for rows.Next() {
			var r model.AutomationRun
			if err := rows.Scan(&r.AutomationID, &r.Started); err != nil {
				rows.Close()
				return err
			}
			stale = append(stale, r)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		if len(stale) == 0 {
			return errNoAutomationChanges
		}
		for _, r := range stale {
			if err := recordAutomationResult(tx, r.AutomationID, r.Started, model.AutomationRunFailed, staleError); err != nil {
				return err
			}
		}
		return nil
	})
}
