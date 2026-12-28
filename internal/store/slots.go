package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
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
		id, state string
		slots     int
	}
	rows, err := tx.Query("SELECT id,state,slots FROM spaces ORDER BY id")
	if err != nil {
		return empty, err
	}
	var spaces []space
	for rows.Next() {
		var sp space
		if err := rows.Scan(&sp.id, &sp.state, &sp.slots); err != nil {
			rows.Close()
			return empty, err
		}
		spaces = append(spaces, sp)
	}
	if err := rows.Err(); err != nil {
		return empty, err
	}

	total := flow.SlotPlan{Bots: []flow.BotShare{}, Spaces: []flow.SpaceSlotShare{}}
	now := s.now()
	candidates, err := dispatchCandidates(tx, now, false, true)
	if err != nil {
		return empty, err
	}
	situations := map[string]*flow.Situation{}
	for _, sp := range spaces {
		dev, err := spaceAllowedErr(tx, project, sp.id, "dev", p.Settings)
		if err != nil {
			return empty, err
		}
		verify, err := spaceAllowedErr(tx, project, sp.id, "verify", p.Settings)
		if err != nil {
			return empty, err
		}
		checks := newDispatchChecks(sp.id, now, s.day(now), situations)
		shares, err := s.spaceSharesTx(tx, sp.id, now, checks, candidates)
		if err != nil {
			return empty, err
		}
		share := shares.project(project)
		if !dev && !verify && share.Demand == 0 {
			continue
		}
		plan, err := s.slotSharesTx(tx, project, sp.id, share.Available, share.Running, max(0, sp.slots-shares.occupied),
			sp.state == "online", p.Settings, situations[project], candidates, shares.ready)
		if err != nil {
			return empty, err
		}
		total.Spaces = append(total.Spaces, flow.SpaceSlotShare{SpaceID: sp.id, Slots: sp.slots, Running: share.Running,
			Share: share.Share, Available: share.Available, Others: shares.occupied - share.Running, Reason: share.Reason, Bots: plan.Bots})
		total.Total += plan.Total
		total.Occupied += plan.Occupied
		total.OfflineFree += plan.OfflineFree
		total.Free += plan.Free
		total.Eligible += plan.Eligible
		total.Flexible += plan.Flexible
		total.Bots = append(total.Bots, plan.Bots...)
	}
	// Keep developers without a usable space in the top-level bot list so
	// callers can still show why they have no slot grant.
	listed := map[string]bool{}
	for _, bot := range total.Bots {
		listed[bot.BotID] = true
	}
	bots, err := tx.Query(`SELECT id FROM bots WHERE project_id=? AND role='dev' AND enabled AND NOT deleted ORDER BY position,id`, project)
	if err != nil {
		return empty, err
	}
	defer bots.Close()
	for bots.Next() {
		var id string
		if err := bots.Scan(&id); err != nil {
			return empty, err
		}
		if !listed[id] {
			total.Bots = append(total.Bots, flow.BotShare{
				SlotDemand: flow.SlotDemand{BotID: id, Basis: "没有可用的绑定空间"},
				Reason:     "没有配置槽位",
			})
		}
	}
	if err := bots.Err(); err != nil {
		return empty, err
	}
	return total, nil
}

func (s *Store) slotSharesTx(tx *sql.Tx, project, spaceID string, total, busy, spaceFree int, online bool, st model.ProjectSettings, sit *flow.Situation, candidates []dispatchCandidate, startable map[string]dispatchCheck) (flow.SlotPlan, error) {
	var empty flow.SlotPlan
	if sit == nil {
		var err error
		sit, err = situation(tx, project, st, s.now())
		if err != nil {
			return empty, err
		}
	}
	var ready []dispatchCandidate
	for _, q := range candidates {
		if q.projectID != project || q.container || (q.kind != "dev" && q.kind != "verify") {
			continue
		}
		c := flow.Candidate{RunKind: q.kind, TaskID: q.taskID, ProjectID: project}
		decodeJSON(q.deps, &c.Deps)
		decodeJSON(q.areas, &c.Areas)
		decodeJSON(q.changedFiles, &c.Files)
		c.QueuedAt = q.queuedAt
		if ok, _ := flow.Eligible(c, *sit); !ok {
			continue
		}
		if q.kind == "verify" {
			q.botID, q.pinned = q.owner, true
		}
		if ok, err := runSpaceAllowed(tx, q.taskID, project, spaceID, q.kind, st); err != nil {
			return empty, err
		} else if !ok {
			continue
		}
		if q.kind == "dev" && !q.pinned {
			if check, ok := startable[q.runID]; ok {
				q.pinned = !check.pool
				if check.groupOwner != "" {
					q.botID, q.pinned = check.groupOwner, true
				}
			} else if q.mayHaveStarted {
				q.pinned = startedDevFixed(tx, q.taskID, project, q.botID, q.engineKey, q.fallback, q.apiInstance)
			}
		}
		ready = append(ready, q)
	}
	// An open parent may still be untouched. Prefer the first ready group
	// already in progress, falling back to queue order for a fresh batch.
	rows, err := tx.Query(`SELECT p.id, EXISTS(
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
 COUNT(CASE WHEN r.live THEN 1 END),COALESCE(MAX(r.started),0)
 FROM bots b LEFT JOIN (
 SELECT CASE WHEN r.kind='dev' THEN r.bot_id ELSE t.bot_id END owner,(`+liveRun+`) live,r.started
 FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.space_id=? AND r.kind IN ('dev','verify')
 ) r ON r.owner=b.id
 WHERE b.project_id=? AND b.engine_space_id=? AND b.role='dev' AND b.enabled AND NOT b.deleted
 GROUP BY b.id ORDER BY b.position,b.id`, project, spaceID, project, spaceID)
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
	over, spend := overBudget(tx, project, s.day(s.now()), st)
	available := map[string]bool{}
	for i := range bots {
		b := &bots[i]
		available[b.BotID], b.Utilization, b.Basis, err = slotAccount(tx, spaceID, online, b.key, b.fallback, b.BotID)
		if err != nil {
			return empty, err
		}
	}
	var demands []flow.SlotDemand
	canAdvance := map[string]bool{}
	for _, b := range bots {
		for _, q := range ready {
			if q.pinned && q.botID != b.BotID || !q.pinned && !takesLevel(b.levels, q.size) {
				continue
			}
			b.Queued++
			check, canStart := startable[q.runID]
			usable := true
			if check.pool {
				usable = available[b.BotID]
				if q.apiInstance > 0 {
					usable = engineAvailable(tx, spaceID, pinAPIKey(b.key, q.apiInstance), b.BotID) ||
						engineAvailable(tx, spaceID, pinAPIKey(b.fallback, q.apiInstance), b.BotID)
				}
			}
			if canStart && usable {
				b.HasQuota = true
				if active != "" && q.parent == active {
					canAdvance[b.BotID] = true
					if q.botID == b.BotID {
						b.ActiveParent = q.parent
					}
				}
			}
		}
		if over {
			b.Basis += fmt.Sprintf("；项目每日预算已用 $%.2f / $%.2f，次日恢复", spend.Cost, st.DailyBudget)
		}
		demands = append(demands, b.SlotDemand)
	}
	free := min(max(0, total-busy), spaceFree)
	if !online {
		free = 0
	}
	plan := flow.PlanAvailableSlots(total, busy, max(0, total-busy-free), demands)
	if online {
		plan.OfflineFree = 0
	}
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
func slotAccount(tx *sql.Tx, sp string, online bool, key, fallback, botID string) (bool, float64, string, error) {
	if !online {
		return false, 0, "没有在线的开发空间", nil
	}
	var reasons []string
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
			why += " " + kind + " " + atBeijing(until, "01-02 15:04")
		}
		reasons = append(reasons, why)
	}
	return false, 0, strings.Join(reasons, "；"), nil
}
