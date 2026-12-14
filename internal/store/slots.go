package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"cadora/internal/flow"
)

// SlotShares reads a single snapshot. No dispatch, quota reset or rotation
// cursor is written by a dashboard refresh.
func (s *Store) SlotShares(project string) (flow.SlotPlan, error) {
	var empty flow.SlotPlan
	tx, err := s.db.Begin()
	if err != nil {
		return empty, err
	}
	defer tx.Rollback()
	p, err := projectTx(tx, project)
	if err != nil {
		return empty, err
	}
	type space struct {
		id, state   string
		slots, busy int
	}
	rows, err := tx.Query(`SELECT s.id,s.state,s.slots,COUNT(r.id) FROM spaces s
 LEFT JOIN runs r ON r.space_id=s.id AND r.state='running' GROUP BY s.id ORDER BY s.id`)
	if err != nil {
		return empty, err
	}
	var spaces []space
	for rows.Next() {
		var sp space
		if err := rows.Scan(&sp.id, &sp.state, &sp.slots, &sp.busy); err != nil {
			rows.Close()
			return empty, err
		}
		spaces = append(spaces, sp)
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}
	var total, busy, offlineFree int
	var online []string
	for _, sp := range spaces {
		if spaceAllowed(tx, project, sp.id, "dev", p.Settings) {
			total += sp.slots
			busy += sp.busy
			if sp.state == "online" {
				online = append(online, sp.id)
			} else {
				offlineFree += max(0, sp.slots-sp.busy)
			}
		}
	}
	queue, err := queuedRuns(tx, project)
	if err != nil {
		return empty, err
	}
	done, err := taskCompletion(tx, project)
	if err != nil {
		return empty, err
	}
	blocked := dependencyGraph(queue, done)
	// Started work held for quota stays with its original bot (T-158).
	for i, q := range queue {
		if q.kind == "dev" && !q.pinned && q.bot != "" && len(blocked[q.task]) == 0 {
			_, queue[i].pinned = keptForQuota(tx, project, q.task, q.bot, q.kind)
		}
	}
	active := map[string]bool{}
	rows, err = tx.Query("SELECT id FROM tasks WHERE project_id=? AND kind='parent' AND state='triage'", project)
	if err != nil {
		return empty, err
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return empty, err
		}
		active[id] = true
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}
	type developer struct {
		flow.SlotDemand
		key, fallback string
		levels        []string
	}
	rows, err = tx.Query(`SELECT b.id,b.engine_key,b.fallback_engine,b.levels,
 COUNT(CASE WHEN r.state='running' THEN 1 END),COALESCE(MAX(r.started),0)
 FROM bots b LEFT JOIN runs r ON r.bot_id=b.id AND r.kind='dev'
 WHERE b.project_id=? AND b.role='dev' AND b.enabled AND NOT b.deleted
 GROUP BY b.id ORDER BY b.position,b.id`, project)
	if err != nil {
		return empty, err
	}
	var bots []developer
	for rows.Next() {
		var b developer
		var levels string
		if err := rows.Scan(&b.BotID, &b.key, &b.fallback, &levels, &b.Running, &b.LastStart); err != nil {
			rows.Close()
			return empty, err
		}
		decodeJSON(levels, &b.levels)
		bots = append(bots, b)
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}
	over, spend := overBudget(tx, project, s.day(s.now()), p.Settings)
	var demands []flow.SlotDemand
	for _, b := range bots {
		// Pool tasks are candidates for each compatible bot, not reservations.
		var checked, ok bool
		var basis []string
		for _, q := range queue {
			if q.kind != "dev" || len(blocked[q.task]) > 0 {
				continue
			}
			if q.pinned && q.bot != b.BotID || !q.pinned && !takesLevel(b.levels, q.size) {
				continue
			}
			b.Queued++
			if !checked {
				var why string
				ok, why, err = slotAccount(tx, online, b.key, b.fallback, b.BotID)
				if err != nil {
					return empty, err
				}
				checked = true
				basis = append(basis, why)
			}
			if ok && !over {
				b.HasQuota = true
				if active[q.parent] && b.ActiveParent == "" {
					b.ActiveParent = q.parent
				}
			}
		}
		if over {
			basis = append(basis, fmt.Sprintf("项目每日预算已用 $%.2f / $%.2f，次日恢复", spend.Cost, p.Settings.DailyBudget))
		}
		b.Basis = strings.Join(basis, "；")
		demands = append(demands, b.SlotDemand)
	}
	return flow.PlanAvailableSlots(total, busy, offlineFree, demands), nil
}

// Use the same account labels and state as engineUsable, retaining
// the evidence behind a limit instead of inferring it from bot status.
func slotAccount(tx *sql.Tx, spaces []string, key, fallback, botID string) (bool, string, error) {
	var reasons []string
	for _, sp := range spaces {
		for _, k := range []string{key, fallback} {
			if k == "" {
				continue
			}
			label := engineLabel(k)
			var state, reason, source, limitBot string
			var until int64
			var reset bool
			err := tx.QueryRow(`SELECT state,limit_reason,limit_source,limited_until,limit_reset,limit_bot
 FROM engine_accounts WHERE space_id=? AND engine=?`, sp, label).Scan(&state, &reason, &source, &until, &reset, &limitBot)
			name := sp + " / " + label
			if errors.Is(err, sql.ErrNoRows) {
				reasons = append(reasons, name+" 无账户")
				continue
			}
			if err != nil {
				return false, "", err
			}
			if state == "ok" {
				return true, name + " 账户可用", nil
			}
			if state == "limited" && limitBot != "" && limitBot != botID {
				return true, name + " 账户只对其他 bot 暂停，本 bot 可用", nil
			}
			why := name + " " + state + " " + source + " " + reason
			if until > 0 {
				kind := "重试时间"
				if reset {
					kind = "额度重置时间"
				}
				why += " " + kind + time.UnixMilli(until).UTC().Format(time.RFC3339)
			}
			reasons = append(reasons, why)
		}
	}
	if len(spaces) == 0 {
		return false, "没有在线的开发空间", nil
	}
	return false, strings.Join(reasons, "；"), nil
}
