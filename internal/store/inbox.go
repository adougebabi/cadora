package store

import "cadora/internal/model"

// Derive membership on each read. Keep the account key used by dismiss and
// reset: accounts on different spaces can have different retry times.
// scope "" reads every project; otherwise the queries carry the project id (T-755): its tasks, and the
// accounts of the spaces only it is assigned to (soleOwnedSpaces). Only the scope is narrowed; which
// items show is unchanged.
func (s DBReader) blockedInbox(decisions []model.Decision, dismissed map[string]bool, scope string) ([]model.InboxItem, error) {
	var items []model.InboxItem
	accounts := map[model.QuotaTarget]int{}
	quota := func(target model.QuotaTarget, title, detail string, at int64, limited bool) *model.InboxItem {
		if i, ok := accounts[target]; ok {
			return &items[i]
		}
		key := "quota:" + target.SpaceID + ":" + target.Name
		it := model.InboxItem{
			ID: key, Kind: "quota", Title: title, Detail: detail, At: at,
			Waiting: dismissed[key], Actions: []model.Action{},
		}
		if limited {
			it.QuotaTarget = &target
		}
		if !it.Waiting {
			it.Actions = append(it.Actions, model.Action{ID: "ok", Label: "等它恢复", Primary: true})
		}
		accounts[target] = len(items)
		items = append(items, it)
		return &items[len(items)-1]
	}

	rows, err := s.query(`SELECT e.space_id, s.name, e.engine, e.limited_until,e.limit_reason,e.limit_reset,e.limit_source,e.probe_at,e.probe_note
		FROM engine_accounts e JOIN spaces s ON s.id=e.space_id
		WHERE e.state='limited' AND e.limit_source!='quick_failure'
			AND (?='' OR e.space_id IN (`+soleOwnedSpaces+`))
		ORDER BY s.id,e.engine`, scope, scope)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var target model.QuotaTarget
		var space, reason, source, note string
		var until, probeAt int64
		var reset bool
		if err := rows.Scan(&target.SpaceID, &space, &target.Name, &until, &reason, &reset, &source, &probeAt, &note); err != nil {
			rows.Close()
			return nil, err
		}
		label := "额度受限"
		if source == "auth" || source == "api_auth" {
			label = "鉴权失败"
		}
		quota(target, space+" · "+target.Name+" "+label, s.limitHint(reason, until, reset)+s.probeHint(probeAt, note), s.now(), true)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// A suspended run can outlive its account limit until the next sweep.
	// Only the latest run counts. A successful retry must retire the old alert.
	rows, err = s.query(`SELECT t.id,t.project_id,t.title,t.state,t.parked_reason,t.updated,
		coalesce(r.space_id,''),coalesce(r.engine,''),coalesce(r.state='queued',0),coalesce(`+quotaWaitingRun+`,0)
		FROM tasks t LEFT JOIN runs r ON r.rowid=(SELECT n.rowid FROM runs n WHERE n.task_id=t.id ORDER BY n.rowid DESC LIMIT 1)
		WHERE t.kind<>'parent' AND (t.state IN ('parked','failed')
			OR (t.state='developing' AND t.parked_reason<>'' AND coalesce(r.state,'') NOT IN ('queued','running'))
			OR (? AND r.state='queued' AND r.cancel=0 AND (`+runnableTaskState+`)))
			AND (?='' OR t.project_id=?)
		ORDER BY t.project_id,t.rowid`, len(accounts) > 0, scope, scope)
	if err != nil {
		return nil, err
	}
	type candidate struct {
		model.InboxTask
		reason            string
		at                int64
		target            model.QuotaTarget
		queued, suspended bool
	}
	var tasks []candidate
	for rows.Next() {
		var t candidate
		if err := rows.Scan(&t.ID, &t.ProjectID, &t.Title, &t.State, &t.reason, &t.at, &t.target.SpaceID, &t.target.Name, &t.queued, &t.suspended); err != nil {
			rows.Close()
			return nil, err
		}
		tasks = append(tasks, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// A decision card about the task already carries its failure; drop only that duplicate.
	// A suggestion raised from an investigation names the task but is not about its failure.
	deciding := map[string]bool{}
	for _, d := range decisions {
		if d.TaskID != "" && d.Kind != decisionInvestigationProposal {
			deciding[d.TaskID] = true
		}
	}
	// With a scope, an account on a space other projects share (or nobody is assigned) is of unknown
	// ownership: its alert stays out of this project's inbox even when one of its tasks waits on it.
	owned := map[string]bool{}
	if scope != "" {
		rows, err := s.query(soleOwnedSpaces, scope)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			owned[id] = true
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	var project string
	var waits waitSnapshot
	for _, t := range tasks {
		if t.suspended && t.State == "parked" && scope != "" && !owned[t.target.SpaceID] {
			continue
		}
		if t.suspended && t.State == "parked" {
			it := quota(t.target, t.target.Name+" 额度受限", firstNonEmpty(t.reason, "等待重新检测额度"), t.at, false)
			it.AffectedTasks = append(it.AffectedTasks, t.InboxTask)
			continue
		}
		if t.queued && t.State != "parked" && t.State != "failed" {
			// Reuse scheduler eligibility, including dependencies, pool and fallback.
			if project != t.ProjectID {
				project = t.ProjectID
				waits = s.waitReasons(project)
			}
			if target := waits.targets[t.ID]; target != nil {
				if i, ok := accounts[*target]; ok {
					items[i].AffectedTasks = append(items[i].AffectedTasks, t.InboxTask)
				}
			}
			continue
		}
		if deciding[t.ID] {
			continue
		}
		actions := []model.Action{{ID: "view", Label: "查看详情", Primary: true}}
		if t.State == "parked" {
			actions = []model.Action{{ID: "view", Label: "查看详情"}, {ID: "retry", Label: "重试", Primary: true}}
		}
		items = append(items, model.InboxItem{
			ID: "failure:" + t.ID, Kind: "failure", TaskID: t.ID, ProjectID: t.ProjectID,
			Title: t.Title, Detail: firstNonEmpty(t.reason, "任务已停止，请查看运行记录"), At: t.at,
			Actions: actions,
		})
	}
	return items, nil
}
