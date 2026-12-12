package store

import (
	"database/sql"
	"fmt"
	"os"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// RunStalledAfter: a running run whose log has not grown for this long is shown as possibly stuck.
const RunStalledAfter = 10 * time.Minute

// RunOvertimeGrace: a run still "running" this long past its time limit is given up on (the space should
// have stopped it at the limit), so it never holds a slot for good.
const RunOvertimeGrace = 10 * time.Minute

// waitReasons says, for each task of a project with a queued run, why that run has not started yet —
// the same checks NextRun makes, phrased for people. A task whose run would start at the next poll gets
// "马上开始". Tasks left "ready" without any run get a reason too (Sweep queues a run for them).
func (s *Store) waitReasons(projectID string) map[string]string {
	return s.waitReasonsWithTargets(projectID, nil)
}

func (s *Store) waitReasonsWithTargets(projectID string, targets map[string]*model.QuotaTarget) map[string]string {
	out := map[string]string{}
	tx, err := s.db.Begin()
	if err != nil {
		return out
	}
	defer tx.Rollback()
	p, err := projectTx(tx, projectID)
	if err != nil {
		return out
	}
	st := p.Settings
	sit, err := situation(tx, projectID, st)
	if err != nil {
		return out
	}

	type spaceInfo struct {
		id, name, state string
		free, slots     int
	}
	var spaces []spaceInfo
	rows, err := tx.Query("SELECT id, name, state, slots FROM spaces ORDER BY name")
	if err != nil {
		return out
	}
	for rows.Next() {
		var sp spaceInfo
		rows.Scan(&sp.id, &sp.name, &sp.state, &sp.slots)
		spaces = append(spaces, sp)
	}
	rows.Close()
	for i := range spaces {
		var busy int
		tx.QueryRow("SELECT COUNT(*) FROM runs WHERE space_id=? AND state='running'", spaces[i].id).Scan(&busy)
		spaces[i].free = max(spaces[i].slots-busy, 0)
	}

	rows, err = tx.Query(`SELECT r.task_id, r.kind, t.deps, t.areas, t.changed_files, t.size, COALESCE(b.engine_key,''), COALESCE(b.fallback_engine,''), r.bot_id, t.bot_pinned
		FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN bots b ON b.id=r.bot_id
		WHERE r.state='queued' AND r.cancel=0 AND (`+runnableTaskState+`) AND t.project_id=?
			AND NOT EXISTS (SELECT 1 FROM runs r2 WHERE r2.task_id=r.task_id AND r2.state='running')
		ORDER BY `+runClassCol+`, t.queue_pos, r.created, r.id`, projectID)
	if err != nil {
		return out
	}
	type queuedRun struct {
		task, kind, deps, areas, files, size, engine, fallback, bot string
		pinned                                                      bool
	}
	var queued []queuedRun
	for rows.Next() {
		var q queuedRun
		rows.Scan(&q.task, &q.kind, &q.deps, &q.areas, &q.files, &q.size, &q.engine, &q.fallback, &q.bot, &q.pinned)
		queued = append(queued, q)
	}
	rows.Close()

	over, spend := overBudget(tx, projectID, s.day(s.now()), st)
	for _, q := range queued {
		if _, seen := out[q.task]; seen {
			continue
		}
		agent := q.kind == "dev" || q.kind == "design"
		if agent && over {
			out[q.task] = fmt.Sprintf("今天的预算 $%.2f 已用完（已花 $%.2f），明天自动恢复；也可以在项目设置里调高", st.DailyBudget, spend.Cost)
			continue
		}
		fc := flow.Candidate{RunKind: q.kind, ProjectID: projectID, TaskID: q.task}
		decodeJSON(q.deps, &fc.Deps)
		decodeJSON(q.areas, &fc.Areas)
		decodeJSON(q.files, &fc.Files)
		if ok, why := flow.Eligible(fc, *sit); !ok {
			if strings.HasPrefix(why, "等你处理的事") {
				why += fmt.Sprintf("（上限 %d，可以先处理收件箱，或在项目设置里调高）", st.HumanWipCap)
			}
			out[q.task] = why
			continue
		}
		// Which spaces could take it: allowed for this kind, online, and (for agent runs) with the engine.
		var allowed, online, withEngine []*spaceInfo

		for i := range spaces {
			sp := &spaces[i]
			if !spaceAllowed(tx, projectID, sp.id, q.kind, st) {
				continue
			}
			allowed = append(allowed, sp)
			if sp.state != "online" {
				continue
			}
			online = append(online, sp)
			if q.kind == "resolve" {
				if _, ok := pickResolveBot(tx, sp.id, projectID); ok && spaceHasFeature(tx, sp.id, FeatureResolve) {
					withEngine = append(withEngine, sp)
				}
				continue
			}
			if agent && !q.pinned {
				if _, ok := pickPoolBot(tx, sp.id, projectID, q.kind, q.size, q.bot); ok {
					withEngine = append(withEngine, sp)
				}
				continue
			}
			if !agent || engineUsable(tx, sp.id, q.engine) || (q.fallback != "" && engineUsable(tx, sp.id, q.fallback)) {
				withEngine = append(withEngine, sp)
			}
		}
		switch {
		case len(allowed) == 0:
			out[q.task] = "项目还没有分配能做这一步的空间"
			continue
		case len(online) == 0:
			out[q.task] = "能做这一步的空间都不在线"
			continue
		case len(withEngine) == 0:
			keys := []string{q.engine, q.fallback}
			if q.kind == "resolve" {
				out[q.task] = "能解决冲突的 bot 现在都用不了（没有可用引擎，或空间还没更新）"
				continue
			} else if !q.pinned && agent {
				out[q.task], keys = poolSummary(tx, projectID, q.kind, q.size)
			} else if lbl := engineLabel(q.engine); lbl != "" {
				out[q.task] = "没有空间能跑这个引擎（" + lbl + "）"
			} else {
				out[q.task] = "没有空间能跑这个引擎"
			}
			// Only consider accounts that could serve this task, including fallbacks.
			var earliest int64
			for _, sp := range online {
				for _, key := range keys {
					if key == "" {
						continue
					}
					var until int64
					var reason string
					var reset, local bool
					label := engineLabel(key)
					err := tx.QueryRow("SELECT limited_until,limit_reason,limit_reset,limit_source='quick_failure' FROM engine_accounts WHERE space_id=? AND engine=? AND state='limited'", sp.id, label).Scan(&until, &reason, &reset, &local)
					if err == nil && (earliest == 0 || until < earliest) {
						earliest = until
						if targets != nil {
							delete(targets, q.task)
							if !local {
								targets[q.task] = &model.QuotaTarget{SpaceID: sp.id, Name: label}
							}
						}
						out[q.task] = sp.name + " · " + label + " " + s.limitHint(reason, until, reset)
					}
				}
			}
			continue
		}
		var free *spaceInfo
		for _, sp := range withEngine {
			if sp.free > 0 {
				free = sp
				break
			}
		}
		if free == nil {
			used, total := 0, 0
			for _, sp := range withEngine {
				total += sp.slots
				used += sp.slots - sp.free
			}
			out[q.task] = fmt.Sprintf("槽位已满（%d/%d），等前面的运行结束", used, total)
			continue
		}
		free.free--
		out[q.task] = "马上开始"
	}

	// Ready tasks with nothing queued or running would wait forever; Sweep queues a run for them.
	rows, err = tx.Query(`SELECT id FROM tasks t WHERE project_id=? AND state='ready'
		AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('queued','running'))`, projectID)
	if err == nil {
		for rows.Next() {
			var id string
			rows.Scan(&id)
			out[id] = "没有排队中的运行，马上重新排队"
		}
		rows.Close()
	}
	return out
}

// fillWaiting sets Waiting on the tasks of one project.
func (s *Store) fillWaiting(projectID string, tasks []model.Task) {
	targets := map[string]*model.QuotaTarget{}
	reasons := s.waitReasonsWithTargets(projectID, targets)
	for i := range tasks {
		tasks[i].QuotaTarget = targets[tasks[i].ID]
		tasks[i].Waiting = reasons[tasks[i].ID]
		s.refreshSuspension(&tasks[i])
	}
}

// requeueOrphans queues a run for ready tasks that have none (a lost update, an old bug): without it
// they would never be picked up.
func requeueOrphans(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT t.id, t.kind, t.bot_id, t.project_id FROM tasks t WHERE t.state='ready' AND t.kind IN ('dev','design','knowledge')
		AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('queued','running'))`)
	if err != nil {
		return err
	}
	type orphan struct{ id, kind, bot, project string }
	var list []orphan
	for rows.Next() {
		var o orphan
		rows.Scan(&o.id, &o.kind, &o.bot, &o.project)
		list = append(list, o)
	}
	rows.Close()
	for _, o := range list {
		if err := queueRun(tx, now, o.id, o.kind, o.bot, 1); err != nil {
			return err
		}
		if _, err := insertMessage(tx, now, "group:"+o.project, "system", "event", map[string]any{"text": o.id + " 是待开始状态却没有排队的运行，已重新排队"}); err != nil {
			return err
		}
	}
	return nil
}

// slotRuns lists what is running on a space: one entry per occupied slot.
func (s *Store) slotRuns(spaceID string) ([]model.SlotRun, error) {
	rows, err := s.db.Query(`SELECT r.id, r.task_id, t.project_id, t.title, r.kind, r.started, r.heartbeat, COALESCE(b.name,'') FROM runs r
		JOIN tasks t ON t.id=r.task_id LEFT JOIN bots b ON b.id=r.bot_id WHERE r.space_id=? AND r.state='running' ORDER BY r.started`, spaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.SlotRun{}
	now := s.now()
	for rows.Next() {
		var r model.SlotRun
		var heartbeat int64
		if err := rows.Scan(&r.RunID, &r.TaskID, &r.ProjectID, &r.Title, &r.Kind, &r.StartedAt, &heartbeat, &r.Bot); err != nil {
			return nil, err
		}
		// Last activity: the last log line (the log file's time), else the start.
		r.LastActivity = r.StartedAt
		if fi, err := os.Stat(s.logPath(r.RunID)); err == nil && fi.ModTime().UnixMilli() > r.LastActivity {
			r.LastActivity = fi.ModTime().UnixMilli()
		}
		r.Stalled = now-r.LastActivity > RunStalledAfter.Milliseconds() || now-heartbeat > RunLostAfter.Milliseconds()/2
		out = append(out, r)
	}
	return out, rows.Err()
}
