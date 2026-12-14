package store

import (
	"strings"

	"cadora/internal/model"
	"cadora/internal/pricing"
)

// Per-task usage: what each run of a task took, and the sum. Subscription engines bill against 5h / 7d
// windows shared by every task on the account, so a task's own share is only visible in tokens; the cost
// is what those tokens would cost at API prices — the engine's own figure when it reported one,
// otherwise the built-in price table. It is for comparing tasks, not a bill.

// modelRun: run kinds that start a model. Verify and integrate run scripts and git, and cost nothing.
func modelRun(kind string) bool {
	return kind == "dev" || kind == "design" || kind == "investigate" || kind == "resolve"
}

// runUsage prices one run's ledger figures. ok is false when the run has nothing to show.
func runUsage(kind, engineModel string, in, out, cached, cacheWrite int64, cost float64) (model.RunUsage, bool) {
	u := model.RunUsage{Input: in, Output: out, Cached: cached, CacheWrite: cacheWrite, Model: engineModel, Known: in+out > 0}
	switch {
	case cost > 0:
		u.Cost, u.CostSource = cost, "engine"
	case u.Known:
		if c, ok := pricing.Calculate(engineModel, in, out, cached, cacheWrite); ok {
			u.Cost, u.CostSource = c, "price"
		}
	}
	if !u.Known && u.Cost == 0 && !modelRun(kind) {
		return u, false
	}
	// "<synthetic>" is Claude Code's own error message, not a model: nothing reached the API.
	if strings.HasPrefix(u.Model, "<") {
		u.Model = ""
	}
	return u, true
}

// runUsages reads the ledger for the given tasks' runs: usage and kind, keyed by run id.
func (s *Store) runUsages(taskIDs []string) (map[string]model.RunUsage, map[string]string, error) {
	out, kinds := map[string]model.RunUsage{}, map[string]string{}
	if len(taskIDs) == 0 {
		return out, kinds, nil
	}
	args := make([]any, len(taskIDs))
	for i, id := range taskIDs {
		args[i] = id
	}
	rows, err := s.db.Query(`SELECT r.id, r.kind, COALESCE(MAX(u.model),''),
		COALESCE(SUM(u.tokens_in),0), COALESCE(SUM(u.tokens_out),0), COALESCE(SUM(u.tokens_cached),0),
		COALESCE(SUM(u.tokens_cache_write),0), COALESCE(SUM(u.cost),0),
		CASE WHEN json_valid(r.result) THEN COALESCE(json_extract(r.result,'$.costEstimated'),0) ELSE 0 END
		FROM runs r LEFT JOIN usage_ledger u ON u.run_id=r.id AND u.kind='run'
		WHERE r.task_id IN (?`+strings.Repeat(",?", len(taskIDs)-1)+`) AND r.state<>'queued'
		GROUP BY r.id, r.kind
		HAVING r.state<>'canceled' OR COUNT(u.run_id)>0`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, kind, m string
		var in, o, c, w int64
		var estimated bool
		var cost float64
		if err := rows.Scan(&id, &kind, &m, &in, &o, &c, &w, &cost, &estimated); err != nil {
			return nil, nil, err
		}
		if u, ok := runUsage(kind, m, in, o, c, w, cost); ok {
			if estimated && cost > 0 {
				u.CostSource = "price"
			}
			out[id], kinds[id] = u, kind
		}
	}
	return out, kinds, rows.Err()
}

// TaskUsage sums what a task's runs took; for a parent task, its sub-tasks' runs too.
func (s *Store) TaskUsage(taskID string) (*model.TaskUsage, error) {
	ids := []string{taskID}
	rows, err := s.db.Query("SELECT id FROM tasks WHERE parent_id=? ORDER BY id", taskID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	runs, kinds, err := s.runUsages(ids)
	if err != nil {
		return nil, err
	}
	t := &model.TaskUsage{Subtasks: len(ids) - 1}
	for id, u := range runs {
		if !modelRun(kinds[id]) && !u.Known {
			continue
		}
		t.Runs++
		if !u.Known {
			t.UnknownRuns++
			continue
		}
		t.Input += u.Input
		t.Output += u.Output
		t.Cached += u.Cached
		t.CacheWrite += u.CacheWrite
		t.Cost += u.Cost
		switch u.CostSource {
		case "price":
			t.Estimated = true
		case "":
			t.Unpriced++
		}
	}
	return t, nil
}
