package store

// TaskUsage covers all started runs, including work before the reporting window.
type TaskUsage struct {
	ID                                           string
	Runs, Reworks                                int
	Input, Output, Cached, Seconds, ReworkTokens int64
	Cost                                         float64
	CostKnown                                    bool
}

type UsageReport struct {
	Tasks []TaskUsage
	// PM calls have no task ID, so both numbers cover the whole project in the window.
	PMTokens, ProjectTokens int64
}

// CompletedUsage selects tasks by completion time (the final state update).
// A zero sinceMillis includes the full history.
func (s *Store) CompletedUsage(projectID string, sinceMillis int64) (UsageReport, error) {
	var report UsageReport
	tx, err := s.db.Begin()
	if err != nil {
		return report, err
	}
	defer tx.Rollback()
	if _, err := projectTx(tx, projectID); err != nil {
		return report, err
	}
	now := s.now()
	err = tx.QueryRow(`SELECT COALESCE(SUM(tokens_in+tokens_out) FILTER (WHERE kind='pm'),0),
		COALESCE(SUM(tokens_in+tokens_out),0) FROM usage_ledger
		WHERE project_id=? AND at BETWEEN ? AND ?`, projectID, sinceMillis, now).
		Scan(&report.PMTokens, &report.ProjectTokens)
	if err != nil {
		return report, err
	}

	// The cap counter can reset when a person grants more attempts. Dispatch
	// messages preserve those rounds and also capture rejected designs.
	rows, err := tx.Query(`WITH backs AS (
		SELECT json_extract(body,'$.taskId') task_id, COUNT(*) n, MIN(at) first_back
		FROM messages WHERE conversation_id=? AND kind='dispatch' AND json_extract(body,'$.rework')=1
		GROUP BY task_id
	), billed AS (
		SELECT run_id, SUM(tokens_in) tokens_in, SUM(tokens_out) tokens_out,
			SUM(tokens_cached) tokens_cached, SUM(seconds) seconds, SUM(cost) cost
		FROM usage_ledger WHERE project_id=? AND kind='run' GROUP BY run_id
	)
	SELECT t.id, MAX(t.rework_count,COALESCE(b.n,0)), COALESCE(b.first_back,0),
		COALESCE(r.kind,''), COALESCE(r.created,0),
		COALESCE(u.tokens_in,json_extract(r.result,'$.inputTokens'),0),
		COALESCE(u.tokens_out,json_extract(r.result,'$.outputTokens'),0),
		COALESCE(u.tokens_cached,json_extract(r.result,'$.cachedTokens'),0),
		COALESCE(u.seconds,MAX(0,(r.ended-r.started)/1000),0), COALESCE(u.cost,r.cost,0)
	FROM tasks t
	LEFT JOIN backs b ON b.task_id=t.id
	LEFT JOIN runs r ON r.task_id=t.id AND r.state<>'queued' AND (r.started>0 OR r.state<>'canceled')
	LEFT JOIN billed u ON u.run_id=r.id
	WHERE t.project_id=? AND t.state='done' AND t.updated BETWEEN ? AND ?
	ORDER BY t.updated DESC,t.id,r.created,r.rowid`, "group:"+projectID, projectID, projectID, sinceMillis, now)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	var task *TaskUsage
	var redoing bool
	for rows.Next() {
		var id, kind string
		var backs int
		var firstBack, created, in, out, cached, seconds int64
		var cost float64
		if err := rows.Scan(&id, &backs, &firstBack, &kind, &created, &in, &out, &cached, &seconds, &cost); err != nil {
			return report, err
		}
		if task == nil || task.ID != id {
			report.Tasks = append(report.Tasks, TaskUsage{ID: id, Reworks: backs, CostKnown: kind != ""})
			task = &report.Tasks[len(report.Tasks)-1]
			redoing = false
		}
		if kind == "" {
			continue
		}
		// Start at the first redispatched work run, including subsequent verification.
		if backs > 0 && task.Runs > 0 && created >= firstBack && (kind == "dev" || kind == "design" || kind == "knowledge") {
			redoing = true
		}
		if redoing {
			task.ReworkTokens += in + out
		}
		task.Runs++
		task.Input += in
		task.Output += out
		task.Cached += cached
		task.Seconds += seconds
		task.Cost += cost
		// Unpriced engines report zero. Local checks and git operations are free.
		if cost == 0 && (in+out > 0 || kind == "dev" || kind == "design") {
			task.CostKnown = false
		}
	}
	return report, rows.Err()
}
