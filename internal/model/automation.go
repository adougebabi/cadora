package model

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

const (
	AutomationPMPrompt    = "pm_prompt"
	AutomationDailyReport = "daily_report"
	AutomationRetroWeekly = "retro_weekly"

	AutomationRunRunning = "running"
	AutomationRunDone    = "done"
	AutomationRunFailed  = "failed"
	AutomationRunSkipped = "skipped"
)

// Automation stores project-level scheduling and the most recent completed run.
type Automation struct {
	ID         string
	ProjectID  string
	BuiltinKey string
	Name       string
	Kind       string
	Schedule   AutomationSchedule
	Prompt     string
	Target     string
	Enabled    bool
	CreatedBy  string
	Source     string
	SourceMsg  string
	CreatedAt  int64
	UpdatedAt  int64
	NextRunAt  int64
	LastRunAt  int64
	LastStatus string
	LastError  string
}

type AutomationRun struct {
	ID           string
	AutomationID string
	ProjectID    string
	DueAt        int64
	Started      int64
	Ended        int64
	State        string
	Error        string
	MessageID    string
}

type AutomationSchedule struct {
	Kind     string `json:"kind,omitempty"`
	At       string `json:"at,omitempty"`
	Weekdays []int  `json:"weekdays,omitempty"`
	Minutes  int    `json:"minutes,omitempty"`
}

func (s AutomationSchedule) Validate() error {
	if s.Kind == "daily" || s.Kind == "weekly" {
		at, err := time.Parse("15:04", s.At)
		if err != nil || at.Format("15:04") != s.At {
			return fmt.Errorf("schedule.at 必须为 HH:MM（00:00–23:59）")
		}
	}
	switch s.Kind {
	case "daily":
	case "weekly":
		if len(s.Weekdays) == 0 {
			return fmt.Errorf("schedule.weekdays 至少选择一天，范围为 1–7（周一到周日）")
		}
		for _, day := range s.Weekdays {
			if day < 1 || day > 7 {
				return fmt.Errorf("schedule.weekdays 的每一天必须在 1–7 范围内（周一到周日）")
			}
		}
	case "interval":
		if s.Minutes < 30 || s.Minutes > 10080 {
			return fmt.Errorf("schedule.minutes 必须在 30–10080 分钟范围内")
		}
	default:
		return fmt.Errorf("schedule.kind 必须为 daily、weekly 或 interval")
	}
	return nil
}

func (s AutomationSchedule) ScheduleText() string {
	if s.Validate() != nil {
		return ""
	}
	switch s.Kind {
	case "daily":
		return "每天 " + s.At
	case "weekly":
		var days []string
		for i, name := range []string{"一", "二", "三", "四", "五", "六", "日"} {
			if slices.Contains(s.Weekdays, i+1) {
				days = append(days, name)
			}
		}
		return "每周" + strings.Join(days, "、") + " " + s.At
	default: // interval
		if s.Minutes%60 == 0 {
			return fmt.Sprintf("每 %d 小时", s.Minutes/60)
		}
		return fmt.Sprintf("每 %d 分钟", s.Minutes)
	}
}

func (a Automation) ScheduleText() string {
	if a.Kind == AutomationRetroWeekly {
		return "每周一次 · 复盘时段内"
	}
	return a.Schedule.ScheduleText()
}

// Next returns the first scheduled time strictly after after, in Beijing time.
// An invalid schedule has no next time.
func (s AutomationSchedule) Next(after time.Time) time.Time {
	if s.Validate() != nil {
		return time.Time{}
	}
	after = after.In(Beijing)
	if s.Kind == "interval" {
		return after.Add(time.Duration(s.Minutes) * time.Minute)
	}
	at, _ := time.Parse("15:04", s.At)
	next := time.Date(after.Year(), after.Month(), after.Day(), at.Hour(), at.Minute(), 0, 0, Beijing)
	if !next.After(after) {
		next = next.AddDate(0, 0, 1)
	}
	if s.Kind == "weekly" {
		for !slices.Contains(s.Weekdays, (int(next.Weekday())+6)%7+1) {
			next = next.AddDate(0, 0, 1)
		}
	}
	return next
}
