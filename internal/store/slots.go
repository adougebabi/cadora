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
	return s.slotSharesTx(tx, project, nil, nil)
}

func (s *Store) slotSharesTx(tx *sql.Tx, project string, sit *flow.Situation, fixed map[string]bool) (flow.SlotPlan, error) {
	var empty flow.SlotPlan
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
		dev := spaceAllowed(tx, project, sp.id, "dev", p.Settings)
		if dev || spaceAllowed(tx, project, sp.id, "verify", p.Settings) {
			total += sp.slots
			busy += sp.busy
			if sp.state == "online" {
				if dev {
					online = append(online, sp.id)
				}
			} else {
				offlineFree += max(0, sp.slots-sp.busy)
			}
		}
	}
	queue, err := queuedRuns(tx, project)
	if err != nil {
		return empty, err
	}
	if sit == nil {
		sit, err = situation(tx, project, p.Settings, s.now())
		if err != nil {
			return empty, err
		}
	}
	var ready []queuedRun
	// Started work held for quota stays with its original bot (T-158).
	for _, q := range queue {
		if q.retryAt > s.now() || (q.kind != "dev" && q.kind != "verify" && q.kind != "integrate") {
			continue
		}
		c := flow.Candidate{RunKind: q.kind, TaskID: q.task, ProjectID: project}
		decodeJSON(q.deps, &c.Deps)
		decodeJSON(q.areas, &c.Areas)
		decodeJSON(q.files, &c.Files)
		if ok, _ := flow.Eligible(c, *sit); !ok {
			continue
		}
		if q.kind != "dev" {
			q.bot, q.pinned = q.owner, true
		}
		if q.kind == "dev" && !q.pinned && q.bot != "" {
			if started, _ := taskStarted(tx, q.task); started {
				// Keep retries on their usable session, but still allow a handoff
				// when an engine is missing or paused after repeated failures.
				for _, sp := range online {
					if engineUsable(tx, sp, q.engine, q.bot) || engineUsable(tx, sp, q.fallback, q.bot) {
						q.pinned = true
						break
					}
				}
				if !q.pinned {
					_, q.pinned = botQuotaHold(tx, project, q.bot, q.kind)
				}
			}
		}
		if fixed != nil && q.pinned {
			fixed[q.task] = true
		}
		ready = append(ready, q)
	}
	// An open parent may still be untouched. Prefer the first ready group
	// already in progress, falling back to queue order for a fresh batch.
	rows, err = tx.Query(`SELECT p.id, EXISTS(
 SELECT 1 FROM tasks child JOIN runs r ON r.task_id=child.id
 WHERE child.parent_id=p.id AND (r.started>0 OR r.state='running'))
 FROM tasks p WHERE p.project_id=? AND p.kind='parent' AND p.state='triage'`, project)
	if err != nil {
		return empty, err
	}
	started := map[string]bool{}
	for rows.Next() {
		var id string
		var hasRun bool
		if err := rows.Scan(&id, &hasRun); err != nil {
			rows.Close()
			return empty, err
		}
		started[id] = hasRun
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}
	active := ""
	for _, q := range ready {
		if progress, open := started[q.parent]; open {
			if active == "" || progress {
				active = q.parent
			}
			if progress {
				break
			}
		}
	}
	type developer struct {
		flow.SlotDemand
		key, fallback string
		levels        []string
	}
	rows, err = tx.Query(`SELECT b.id,b.engine_key,b.fallback_engine,b.levels,
 COUNT(CASE WHEN r.state='running' THEN 1 END),COALESCE(MAX(r.started),0)
 FROM bots b LEFT JOIN (
 SELECT CASE WHEN r.kind='dev' THEN r.bot_id ELSE t.bot_id END owner,r.state,r.started
 FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.kind IN ('dev','verify','integrate')
 ) r ON r.owner=b.id
 WHERE b.project_id=? AND b.role='dev' AND b.enabled AND NOT b.deleted
 GROUP BY b.id ORDER BY b.position,b.id`, project, project)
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
	// Bind fresh siblings only while the previous developer can take this
	// size and has quota. Started retries and explicit pins keep their rules.
	available := map[string]bool{}
	for i := range bots {
		b := &bots[i]
		available[b.BotID], b.Utilization, b.Basis, err = slotAccount(tx, online, b.key, b.fallback, b.BotID)
		if err != nil {
			return empty, err
		}
	}
	for i := range ready {
		q := &ready[i]
		owner := sit.GroupOwner[q.task]
		if q.kind != "dev" || q.pinned || owner == "" {
			continue
		}
		for _, b := range bots {
			if b.BotID == owner && available[owner] && takesLevel(b.levels, q.size) {
				q.bot, q.pinned = owner, true
				break
			}
		}
		if !q.pinned {
			delete(sit.GroupOwner, q.task)
		}
	}
	var demands []flow.SlotDemand
	canAdvance := map[string]bool{}
	for _, b := range bots {
		for _, q := range ready {
			if q.pinned && q.bot != b.BotID || !q.pinned && !takesLevel(b.levels, q.size) {
				continue
			}
			b.Queued++
			if available[b.BotID] && (!over || q.kind != "dev") {
				b.HasQuota = true
				if active != "" && q.parent == active {
					canAdvance[b.BotID] = true
					if q.bot == b.BotID {
						b.ActiveParent = q.parent
					}
				}
			}
		}
		if over {
			b.Basis += fmt.Sprintf("；项目每日预算已用 $%.2f / $%.2f，次日恢复", spend.Cost, p.Settings.DailyBudget)
		}
		demands = append(demands, b.SlotDemand)
	}
	plan := flow.PlanAvailableSlots(total, busy, offlineFree, demands)
	// A rotation grant for the next parent must not displace the only
	// developer who can continue the current one. Move only a free grant.
	if started[active] && plan.Free > 0 && len(canAdvance) > 0 {
		to, from := -1, -1
		for i, b := range plan.Bots {
			if canAdvance[b.BotID] {
				if b.Additional > 0 {
					return plan, nil
				}
				if to < 0 || b.Running < plan.Bots[to].Running {
					to = i
				}
			} else if b.Additional > 0 {
				from = i
			}
		}
		if from >= 0 {
			plan.Bots[from].Additional--
			plan.Bots[from].Reason += "，本轮先推进 " + active
			plan.Bots[to].Additional++
			plan.Bots[to].Reason += "，优先继续 " + active
		}
	}
	return plan, nil
}

// Use the same account labels and state as engineUsable, retaining
// the evidence behind a limit instead of inferring it from bot status.
func slotAccount(tx *sql.Tx, spaces []string, key, fallback, botID string) (bool, float64, string, error) {
	var reasons []string
	for _, sp := range spaces {
		// T-266: the plain API engine stands for each of its instances (each has its own account).
		primary := apiAccountKeys(tx, key)
		for _, k := range append(primary, apiAccountKeys(tx, fallback)...) {
			if k == "" {
				continue
			}
			if id, ok := apiInstanceIDOf(k); ok && !apiInstanceRunnable(tx, id) {
				reasons = append(reasons, sp+" / "+engineLabel(k)+" 实例已停用或未配置完整")
				continue
			}
			label := engineLabel(k)
			var state, reason, source, limitBot string
			var until int64
			var used float64
			var reset bool
			err := tx.QueryRow(`SELECT state,limit_reason,limit_source,limited_until,limit_reset,limit_bot,utilization
 FROM engine_accounts WHERE space_id=? AND engine=?`, sp, label).Scan(&state, &reason, &source, &until, &reset, &limitBot, &used)
			name := sp + " / " + label
			if errors.Is(err, sql.ErrNoRows) {
				reasons = append(reasons, name+" 无账户")
				continue
			}
			if err != nil {
				return false, 0, "", err
			}
			if state == "ok" {
				if used >= 1 {
					reasons = append(reasons, name+" 窗口已用 100%")
					continue
				}
				if contains(primary, k) && used >= NearlyOutOfQuota && engineUsable(tx, sp, fallback, botID) {
					continue
				}
				if used == 0 {
					return true, used, name + " 账户可用", nil
				}
				return true, used, fmt.Sprintf("%s 账户可用，窗口已用 %.1f%%", name, used*100), nil
			}
			if state == "limited" && limitBot != "" && limitBot != botID {
				return true, 0, name + " 账户只对其他 bot 暂停，本 bot 可用", nil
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
		return false, 0, "没有在线的开发空间", nil
	}
	return false, 0, strings.Join(reasons, "；"), nil
}
