package store

import (
	"database/sql"
	"strings"

	"cadora/internal/flow"
)

// Rebuild from actual assignments on each snapshot. A handoff or dependency
// edit must not leave stale locks or synthetic edges in the user's wait graph.
func developmentGroups(tx *sql.Tx, project string, sit *flow.Situation) error {
	rows, err := tx.Query(`SELECT t.id,t.parent_id,t.module,t.deps,t.bot_id,
 EXISTS(SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.kind='dev' AND r.started>0),
 EXISTS(SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state='running' AND r.cancel=0)
 FROM tasks t WHERE t.project_id=? AND t.kind='dev' ORDER BY t.rowid`, project)
	if err != nil {
		return err
	}
	defer rows.Close()
	type member struct {
		id, parent, module, bot string
		started, busy           bool
		deps                    []string
	}
	var tasks []*member
	byID := map[string]*member{}
	for rows.Next() {
		t := new(member)
		var raw string
		if err := rows.Scan(&t.id, &t.parent, &t.module, &raw, &t.bot, &t.started, &t.busy); err != nil {
			return err
		}
		decodeJSON(raw, &t.deps)
		t.module = strings.ToLower(strings.TrimSpace(t.module))
		tasks = append(tasks, t)
		byID[t.id] = t
	}
	if err := rows.Err(); err != nil {
		return err
	}
	links := map[string][]string{}
	connect := func(a, b string) {
		links[a] = append(links[a], b)
		links[b] = append(links[b], a)
	}
	modules := map[[2]string]string{}
	occupied := map[string]string{}
	for _, t := range tasks {
		if t.module != "" {
			key := [2]string{t.parent, t.module}
			if other := modules[key]; other != "" {
				connect(t.id, other)
			}
			modules[key] = t.id
			if t.busy {
				occupied[t.module] = t.id
			}
		}
		// Shared design prerequisites are not development assignments.
		for _, dep := range t.deps {
			if byID[dep] != nil {
				connect(t.id, dep)
			}
		}
	}
	sit.GroupOwner = map[string]string{}
	sit.GroupWait = map[string]string{}
	seen := map[string]bool{}
	for _, t := range tasks {
		if seen[t.id] {
			continue
		}
		group := []string{t.id}
		seen[t.id] = true
		owner, busy := "", ""
		for i := 0; i < len(group); i++ {
			m := byID[group[i]]
			if m.started && m.bot != "" {
				owner = m.bot
			}
			if m.busy {
				busy = m.id
			}
			for _, id := range links[m.id] {
				if !seen[id] {
					seen[id] = true
					group = append(group, id)
				}
			}
		}
		for _, id := range group {
			if !byID[id].started {
				sit.GroupOwner[id] = owner
			}
			if wait := firstNonEmpty(busy, occupied[byID[id].module]); wait != "" && wait != id {
				sit.GroupWait[id] = wait
			}
		}
	}
	return nil
}
