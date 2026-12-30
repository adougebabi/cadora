package store

import (
	"database/sql"
	"fmt"
	"sort"

	"cadora/internal/flow"
	"cadora/internal/model"
)

type dispatchCandidate struct {
	runID, taskID, kind, botID, owner, projectID, title, brief, branch, criteria, deps, areas, lastReport, checks, prototypeID string
	botName, engine, engineKey, fallback, model, repo, target, settings                                                        string
	size, changedFiles, parent                                                                                                 string
	queuedAt, apiInstance                                                                                                      int64
	attempt, extraRuns, usedRuns                                                                                               int
	pinned, planRepair, container, mayHaveStarted                                                                              bool
}

func dispatchCandidates(tx *sql.Tx, now int64, merges, regular bool) ([]dispatchCandidate, error) {
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.kind, r.bot_id, t.bot_id, r.attempt, (t.bot_pinned OR r.repair OR json_extract(nullif(r.result,''),'$.transientCount') IS NOT NULL), t.project_id, t.title, t.brief, t.branch, t.criteria, t.deps, t.areas, t.last_report, t.checks, t.prototype_id, t.size, t.changed_files, t.parent_id, r.created,
			COALESCE(b.name,''), COALESCE(b.engine,''), COALESCE(b.engine_key,''), COALESCE(b.fallback_engine,''), COALESCE(b.model,''), p.repo, COALESCE(NULLIF(t.target_branch,''), p.target_branch), p.settings,
				t.api_instance_id, t.extra_runs, EXISTS (SELECT 1 FROM plan_repairs WHERE task_id=t.id),
				(SELECT COUNT(*) FROM runs history WHERE history.task_id=t.id AND history.kind IN ('dev','design','investigate','plan') AND history.repair=0 AND history.state NOT IN ('queued','canceled','transient')),
				CASE WHEN r.kind IN ('dev','verify','integrate') AND t.kind='dev' AND t.parent_id=''
				  AND EXISTS (SELECT 1 FROM tasks child WHERE child.parent_id=t.id)
				  AND NOT EXISTS (SELECT 1 FROM tasks parent WHERE parent.kind='parent' AND parent.project_id=t.project_id AND parent.title=t.title)
				THEN NOT EXISTS (SELECT 1 FROM runs history WHERE history.task_id=t.id AND json_extract(nullif(history.result,''),'$.pushed')=1)
				ELSE 0 END,
				(t.rework_count>0 OR t.changed_files NOT IN ('','[]') OR EXISTS
				 (SELECT 1 FROM runs history WHERE history.task_id=t.id AND history.started>0))
		FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN bots b ON b.id=r.bot_id AND b.enabled AND NOT b.deleted JOIN projects p ON p.id=t.project_id AND p.`+realProject+`
		WHERE r.state='queued' AND r.cancel=0 AND coalesce(json_extract(nullif(r.result,''),'$.retryAt'),0)<=? AND (`+runnableTaskState+`)
		AND CASE WHEN r.kind='integrate' THEN ? ELSE ? END
		AND NOT EXISTS (SELECT 1 FROM runs active WHERE active.task_id=r.task_id AND active.state='running')
		ORDER BY `+dispatchOrder, now, merges, regular)
	if err != nil {
		return nil, dispatchReadFail("查询候选运行", err)
	}
	var cands []dispatchCandidate
	for rows.Next() {
		var c dispatchCandidate
		if err := rows.Scan(&c.runID, &c.taskID, &c.kind, &c.botID, &c.owner, &c.attempt, &c.pinned, &c.projectID, &c.title, &c.brief, &c.branch, &c.criteria, &c.deps, &c.areas, &c.lastReport, &c.checks, &c.prototypeID, &c.size, &c.changedFiles, &c.parent, &c.queuedAt,
			&c.botName, &c.engine, &c.engineKey, &c.fallback, &c.model, &c.repo, &c.target, &c.settings, &c.apiInstance, &c.extraRuns, &c.planRepair, &c.usedRuns, &c.container, &c.mayHaveStarted); err != nil {
			rows.Close()
			return nil, dispatchReadFail("读取候选运行", err)
		}
		cands = append(cands, c)
	}
	rows.Close()
	// T-674: an iteration cut short (a busy or broken database) used to read as "nothing queued" and
	// answer 204: the space idled while the queue looked fine.
	if err := rows.Err(); err != nil {
		return nil, dispatchReadFail("遍历候选运行", err)
	}
	return cands, nil
}

type dispatchChecks struct {
	spaceID, day string
	now          int64
	situations   map[string]*flow.Situation
	settings     map[string]model.ProjectSettings
	overBudget   map[string]bool
	allowed      map[[2]string]bool
	bindings     map[bindingCheckKey]dispatchCheck
}

func newDispatchChecks(spaceID string, now int64, day string, situations map[string]*flow.Situation) *dispatchChecks {
	if situations == nil {
		situations = map[string]*flow.Situation{}
	}
	return &dispatchChecks{spaceID: spaceID, day: day, now: now, situations: situations,
		settings: map[string]model.ProjectSettings{}, overBudget: map[string]bool{},
		allowed: map[[2]string]bool{}, bindings: map[bindingCheckKey]dispatchCheck{}}
}

type bindingCheckKey struct {
	bot, kind string
	instance  int64
}

type dispatchCheck struct {
	reason, bindingKey, groupOwner        string
	pool, useBinding                      bool
	unsupported, overRuns, bindingFailure bool
}

// check is shared by dispatch and the read-only demand calculation. Dispatch
// itself records skips, repairs containers and parks tasks over their run cap.
func (d *dispatchChecks) check(tx *sql.Tx, c dispatchCandidate) (dispatchCheck, error) {
	var check dispatchCheck
	st, ok := d.settings[c.projectID]
	if !ok {
		decodeJSON(c.settings, &st)
		d.settings[c.projectID] = st
	}
	spaceKey := [2]string{c.projectID, c.kind}
	allowed, seen := d.allowed[spaceKey]
	if !seen || c.kind == "investigate" {
		var err error
		allowed, err = runSpaceAllowed(tx, c.taskID, c.projectID, d.spaceID, c.kind, st)
		if err != nil {
			return check, dispatchReadFail("读取空间分配", err)
		}
		d.allowed[spaceKey] = allowed
	}
	if !allowed {
		check.reason = "项目没把这类活分给这个空间"
		return check, nil
	}
	if why, err := spaceCapable(tx, d.spaceID, c.taskID, c.kind, c.kind == "design" && designRunsInCode(tx, c.prototypeID, c.branch, st)); err != nil {
		return check, dispatchReadFail("读取空间能力", err)
	} else if why != "" {
		check.reason, check.unsupported = why, true
		return check, nil
	}
	sit := d.situations[c.projectID]
	if sit == nil {
		var err error
		if sit, err = situation(tx, c.projectID, st, d.now); err != nil {
			return check, dispatchReadFail("读取项目排队状况", err)
		}
		d.situations[c.projectID] = sit
	}
	agent := agentRun(c.kind)
	if agent {
		if st.DailyBudget > 0 {
			over, seen := d.overBudget[c.projectID]
			if !seen {
				spend, err := readSpend(tx, c.projectID, d.day)
				if err != nil {
					return check, dispatchReadFail("读取今日用量", err)
				}
				over = spend.Cost >= st.DailyBudget
				d.overBudget[c.projectID] = over
			}
			if over {
				check.reason = "今天的预算用完了"
				return check, nil
			}
		}
		if !c.planRepair && c.usedRuns >= taskMaxRunsFor(st, c.size)+c.extraRuns {
			check.overRuns = true
			return check, nil
		}
	}
	fc := flow.Candidate{RunKind: c.kind, ProjectID: c.projectID, TaskID: c.taskID, QueuedAt: c.queuedAt}
	decodeJSON(c.deps, &fc.Deps)
	decodeJSON(c.areas, &fc.Areas)
	decodeJSON(c.changedFiles, &fc.Files)
	if ok, why := flow.Eligible(fc, *sit); !ok {
		check.reason = why
		return check, nil
	}
	check.pool = agent && !c.pinned
	check.useBinding = agent && !check.pool || c.kind == "verify" && c.botID != ""
	if check.useBinding {
		key := bindingCheckKey{c.botID, c.kind, c.apiInstance}
		if cached, ok := d.bindings[key]; ok {
			return cached, nil
		}
		binding, err := readDispatchBinding(tx, c.botID)
		if err != nil {
			return check, dispatchReadFail("读取 bot 绑定", err)
		}
		if agent {
			binding.key = dispatchAPIKey(binding.key, c.apiInstance)
		}
		if why := binding.unavailable(tx, c.botID, c.kind); why != "" {
			check.reason, check.bindingFailure = why, true
		} else if binding.space != d.spaceID {
			check.reason = c.botName + " 绑定在别的空间"
		}
		check.bindingKey = binding.key
		d.bindings[key] = check
	}
	if check.pool && c.kind == "dev" {
		if c.mayHaveStarted && startedDevFixed(tx, c.taskID, c.projectID, c.botID, c.engineKey, c.fallback, c.apiInstance) {
			check.pool = false
		} else if owner := sit.GroupOwner[c.taskID]; owner != "" {
			if _, ok := pickRankedBot(tx, d.spaceID, c.projectID, c.kind, c.size, c.botID,
				map[string]flow.BotShare{owner: {Additional: 1}}, false, c.apiInstance); ok {
				check.groupOwner = owner
			}
		}
	}
	return check, nil
}

// Preserve started work on its usable session or while its account is held for quota.
func startedDevFixed(tx *sql.Tx, task, project, bot, key, fallback string, instance int64) bool {
	if bot == "" {
		return false
	}
	started, _ := taskStarted(tx, task)
	if !started {
		return false
	}
	binding, _ := readDispatchBinding(tx, bot)
	if binding.state == "online" &&
		(engineUsable(tx, binding.space, pinAPIKey(key, instance), bot) ||
			engineUsable(tx, binding.space, pinAPIKey(fallback, instance), bot)) {
		return true
	}
	_, held := botQuotaHold(tx, project, bot, "dev")
	return held
}

func dispatchEngine(tx *sql.Tx, spaceID string, c dispatchCandidate, useBinding bool) (key, name, primary string, instance *APIInstanceRef, reason string) {
	key, name, fallback := c.engineKey, c.engine, c.fallback
	agent := agentRun(c.kind)
	if agent && !useBinding {
		key, fallback = pinAPIKey(key, c.apiInstance), pinAPIKey(fallback, c.apiInstance)
	}
	primary = key
	if agent && !useBinding {
		usable := engineUsable(tx, spaceID, key, c.botID)
		if !usable || engineUtilization(tx, spaceID, key) >= NearlyOutOfQuota {
			if engineUsable(tx, spaceID, fallback, c.botID) {
				key, name = fallback, engineLabel(fallback)
			} else if !usable {
				reason = engineLabel(key) + " 在这个空间上用不了（额度或登录）"
				return
			}
		}
	}
	if isAPIKey(key) && (agent || c.kind == "resolve") && hasAPIInstances(tx) {
		if k, ok := pickAPIInstance(tx, spaceID, key, c.botID); ok {
			instance = apiInstanceRef(tx, k)
		}
		if instance == nil {
			reason = "没有可用的 API 引擎实例"
		}
	}
	return
}

type dispatchReadinessKey struct {
	project, kind, bot, size, engine, fallback, groupOwner string
	apiInstance                                            int64
	pool, useBinding                                       bool
}

type spaceSharePlan struct {
	occupied, unallocated int
	projects              map[string]flow.ProjectSlotShare
	demands               map[string]flow.ProjectSlotDemand
	order                 []string
	ready                 map[string]dispatchCheck
}

// spaceSharesTx reads one space's occupancy and demand in the caller's snapshot.
// Candidates arrive in dispatchOrder, so the first ready run in each project
// is also the one that supplies its queue tiebreaker.
func (s *Store) spaceSharesTx(tx *sql.Tx, spaceID string, now int64, checks *dispatchChecks, candidates []dispatchCandidate) (*spaceSharePlan, error) {
	var slots int
	var online bool
	if err := tx.QueryRow("SELECT slots,state='online' FROM spaces WHERE id=?", spaceID).Scan(&slots, &online); err != nil {
		return nil, err
	}
	p := &spaceSharePlan{projects: map[string]flow.ProjectSlotShare{}, demands: map[string]flow.ProjectSlotDemand{}, ready: map[string]dispatchCheck{}}
	rows, err := tx.Query(`SELECT t.project_id, COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE r.space_id=? AND `+regularSlot+` GROUP BY t.project_id`, spaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var d flow.ProjectSlotDemand
		if err := rows.Scan(&d.ProjectID, &d.Running); err != nil {
			return nil, err
		}
		d.Demand = d.Running
		p.demands[d.ProjectID] = d
		p.occupied += d.Running
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	policy, err := activeOverridesTx(tx, now)
	if err != nil {
		return nil, err
	}
	priority := map[string]bool{}
	for _, o := range policy {
		priority[o.ProjectID] = true
	}
	if online {
		startable := map[dispatchReadinessKey]bool{}
		for _, c := range candidates {
			if c.kind == "integrate" || c.container {
				continue
			}
			check, err := checks.check(tx, c)
			if err != nil {
				return nil, err
			}
			if check.reason != "" || check.overRuns {
				continue
			}
			key := dispatchReadinessKey{c.projectID, c.kind, c.botID, c.size, c.engineKey, c.fallback,
				check.groupOwner, c.apiInstance, check.pool, check.useBinding}
			ready, seen := startable[key]
			if !seen {
				ready = canStartOnSpace(tx, spaceID, c, check)
				startable[key] = ready
			}
			if !ready {
				continue
			}
			d := p.demands[c.projectID]
			if d.FirstRunID == "" {
				d.FirstRunID, d.FirstQueuedAt = c.runID, c.queuedAt
			}
			d.ProjectID = c.projectID
			d.Demand++
			p.demands[c.projectID] = d
			p.ready[c.runID] = check
		}
	}
	demands := make([]flow.ProjectSlotDemand, 0, len(p.demands))
	for id, d := range p.demands {
		d.Priority = priority[id]
		p.demands[id] = d
		demands = append(demands, d)
	}
	p.unallocated = slots
	for _, share := range flow.PlanProjectSlots(slots, demands) {
		p.projects[share.ProjectID] = share
		p.unallocated -= share.Share
	}
	p.order = flow.ProjectSlotOrder(demands)
	return p, nil
}

func (p *spaceSharePlan) project(id string) flow.ProjectSlotShare {
	if share, ok := p.projects[id]; ok {
		return share
	}
	return flow.ProjectSlotShare{ProjectID: id, Available: p.unallocated, Reason: "没有可开工的任务"}
}

func canStartOnSpace(tx *sql.Tx, spaceID string, c dispatchCandidate, check dispatchCheck) bool {
	switch {
	case check.useBinding:
		c.engineKey = check.bindingKey
	case c.kind == "resolve":
		b, ok := pickResolveBot(tx, spaceID, c.projectID)
		if !ok {
			return false
		}
		c.botID, c.engineKey = b.id, b.engineKey
	case check.pool:
		if c.kind != "dev" {
			if _, held := botQuotaHold(tx, c.projectID, c.botID, c.kind); held {
				return false
			}
		}
		var shares map[string]flow.BotShare
		if check.groupOwner != "" {
			shares = map[string]flow.BotShare{check.groupOwner: {Additional: 1}}
		}
		b, ok := pickRankedBot(tx, spaceID, c.projectID, c.kind, c.size, c.botID, shares, false, c.apiInstance)
		if !ok {
			return false
		}
		c.botID, c.engineKey, c.fallback = b.id, b.engineKey, b.fallback
	}
	_, _, _, _, why := dispatchEngine(tx, spaceID, c, check.useBinding)
	return why == ""
}

func (p *spaceSharePlan) orderCandidates(candidates []dispatchCandidate) {
	rank := make(map[string]int, len(p.order))
	for i, project := range p.order {
		rank[project] = i + 1
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		a, b := rank[candidates[i].projectID], rank[candidates[j].projectID]
		return a != 0 && (b == 0 || a < b)
	})
}

func (s *Store) noteProjectTurn(spaceID, spaceName string, p *spaceSharePlan, picked dispatchCandidate, waiting []dispatchCandidate) {
	winner := p.demands[picked.projectID]
	for _, c := range waiting {
		if _, ok := p.ready[c.runID]; !ok {
			continue
		}
		loser := p.demands[c.projectID]
		var why string
		switch {
		case picked.projectID == c.projectID:
			why = "先给本项目队列更靠前的任务 " + picked.taskID
		case winner.Priority && !loser.Priority:
			why = "先给临时优先的项目 " + picked.projectID
		case winner.Running < loser.Running:
			why = fmt.Sprintf("先给占用更少的项目 %s（%d 对 %d）", picked.projectID, winner.Running, loser.Running)
		default:
			why = "先给排队更早的任务 " + picked.taskID
		}
		s.noteSkip(c.runID, spaceID, spaceName, "槽位已用，"+why)
	}
}
