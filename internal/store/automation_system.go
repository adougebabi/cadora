package store

import (
	"database/sql"
	"sync"
	"time"

	"cadora/internal/model"
)

// SystemAutomation describes an existing server or space workflow for the project automation list.
type SystemAutomation struct {
	ID           string
	Name         string
	ScheduleText string
	Target       string
	LastRunAt    int64
	NextRunAt    int64
	NextRunText  string
}

type cleanupPatrolTimes struct {
	mu      sync.Mutex
	bySpace map[string]int64
}

func (p *cleanupPatrolTimes) record(space string, at int64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.bySpace == nil {
		p.bySpace = make(map[string]int64)
	}
	p.bySpace[space] = max(p.bySpace[space], at)
}

func (p *cleanupPatrolTimes) latest(spaces []string) int64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	var latest int64
	for _, space := range spaces {
		latest = max(latest, p.bySpace[space])
	}
	return latest
}

func (s *Store) SystemAutomations(projectID string) ([]SystemAutomation, error) {
	project, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	var patrol, signal, hotspot, site sql.NullInt64
	err = s.db.QueryRow(`SELECT
		(SELECT MAX(at) FROM patrol_runs),
		(SELECT MAX(created) FROM retro_runs WHERE project_id=? AND kind=?),
		(SELECT MAX(created) FROM retro_runs WHERE project_id=? AND kind=?),
		(SELECT at FROM site_audits WHERE project_id=?)`,
		projectID, RetroSignalRun, projectID, RetroHotspotRun, projectID).Scan(&patrol, &signal, &hotspot, &site)
	if err != nil {
		return nil, err
	}
	cleanup := s.cleanupPatrol.latest(projectSpaces(s.db, projectID, project.Settings))
	return []SystemAutomation{
		{ID: "sys:pm_patrol", Name: "PM 巡检", ScheduleText: "每 5 分钟", Target: "pm",
			LastRunAt: patrol.Int64, NextRunAt: nextPatrolAt(patrol.Int64, PatrolEvery)},
		{ID: "sys:retro_signal", Name: "指标巡检", ScheduleText: "每天至多一次 · 复盘时段内", Target: "pm",
			LastRunAt: signal.Int64},
		{ID: "sys:retro_hotspot", Name: "热点复盘", ScheduleText: "出现反复失败时", Target: "pm",
			LastRunAt: hotspot.Int64},
		{ID: "sys:site_audit", Name: "站点巡检", ScheduleText: "每 24 小时", Target: "pm",
			LastRunAt: site.Int64, NextRunAt: nextPatrolAt(site.Int64, SiteAuditEvery)},
		{ID: "sys:space_cleanup", Name: "空间清理", ScheduleText: "按空间配置", Target: "group",
			LastRunAt: cleanup},
		{ID: "sys:proactive_report", Name: "主动进展汇报", ScheduleText: "事件触发", Target: "group",
			NextRunText: "事件触发"},
	}, nil
}

func nextPatrolAt(last int64, interval time.Duration) int64 {
	if last <= 0 {
		return 0
	}
	return last + interval.Milliseconds()
}

// WeeklyAutomationTimes reports the last recorded weekly retro and the projected time in Beijing.
func (s *Store) WeeklyAutomationTimes(a model.Automation) (last, next int64, err error) {
	project, err := s.Project(a.ProjectID)
	if err != nil {
		return 0, 0, err
	}
	var latest sql.NullInt64
	if err := s.db.QueryRow("SELECT MAX(created) FROM retro_runs WHERE project_id=? AND kind=?",
		a.ProjectID, RetroWeekly).Scan(&latest); err != nil {
		return 0, 0, err
	}
	if !a.Enabled {
		return latest.Int64, 0, nil
	}

	now := s.Now().In(model.Beijing)
	daysSinceMonday := (int(now.Weekday()) + 6) % 7
	monday := time.Date(now.Year(), now.Month(), now.Day()-daysSinceMonday, 0, 0, 0, 0, model.Beijing)
	nextMonday := monday.AddDate(0, 0, 7)
	from := now
	if latest.Int64 >= monday.UnixMilli() && latest.Int64 < nextMonday.UnixMilli() {
		from = nextMonday
	}
	return latest.Int64, nextRetroWindow(project.Settings, from), nil
}

func nextRetroWindow(settings model.ProjectSettings, from time.Time) int64 {
	if settings.RetroAllowed(from) {
		return from.UnixMilli()
	}
	// Window boundaries are on the minute and repeat within each week.
	until := from.AddDate(0, 0, 7)
	for at := from.Truncate(time.Minute).Add(time.Minute); at.Before(until); at = at.Add(time.Minute) {
		if settings.RetroAllowed(at) {
			return at.UnixMilli()
		}
	}
	return 0
}
