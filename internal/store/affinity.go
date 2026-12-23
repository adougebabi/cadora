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
 EXISTS(SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.kind IN ('dev','design') AND r.state='running' AND r.cancel=0),
 t.state IN ('done','canceled')
 FROM tasks t WHERE t.project_id=? AND t.kind='dev' ORDER BY t.rowid`, project)
	if err != nil {
		return err
	}
	defer rows.Close()
	type member struct {
		id, parent, module, bot string
		started, busy, finished bool
		deps                    []string
	}
	var tasks []*member
	byID := map[string]*member{}
	for rows.Next() {
		t := new(member)
		var raw string
		if err := rows.Scan(&t.id, &t.parent, &t.module, &raw, &t.bot, &t.started, &t.busy, &t.finished); err != nil {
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
	// links: who should continue whose work (the owner below), through finished tasks too. live: who
	// waits for whom, only between unfinished tasks. Joined through a finished task, the waits used to
	// chain unrelated work behind one busy task (2026-12-22: five slots, two busy).
	links, live := map[string][]string{}, map[string][]string{}
	connect := func(a, b string) {
		links[a] = append(links[a], b)
		links[b] = append(links[b], a)
		if !byID[a].finished && !byID[b].finished {
			live[a] = append(live[a], b)
			live[b] = append(live[b], a)
		}
	}
	modules := map[[2]string]string{}
	for _, t := range tasks {
		if t.module != "" {
			key := [2]string{t.parent, t.module}
			if other := modules[key]; other != "" {
				connect(t.id, other)
			}
			modules[key] = t.id
		}
		// Shared design prerequisites are not development assignments.
		for _, dep := range t.deps {
			if byID[dep] != nil {
				connect(t.id, dep)
			}
		}
	}
	order := make([]string, len(tasks))
	for i, t := range tasks {
		order[i] = t.id
	}
	sit.GroupOwner = map[string]string{}
	for _, group := range components(order, links) {
		owner := ""
		for _, id := range group {
			if m := byID[id]; m.started && m.bot != "" {
				owner = m.bot
			}
		}
		for _, id := range group {
			if !byID[id].started {
				sit.GroupOwner[id] = owner
			}
		}
	}
	// A task waits only for a task it is really tied to that is developing or designing right now: not
	// for one in verification (its bot is free), and not across requirements that share a module name.
	sit.GroupWait = map[string]string{}
	for _, group := range components(order, live) {
		busy := ""
		for _, id := range group {
			if byID[id].busy {
				busy = id
			}
		}
		for _, id := range group {
			if busy != "" && busy != id && !byID[id].finished {
				sit.GroupWait[id] = busy
			}
		}
	}
	return nil
}

// components splits ids into groups joined by links, in the given order.
func components(ids []string, links map[string][]string) [][]string {
	seen := map[string]bool{}
	var out [][]string
	for _, first := range ids {
		if seen[first] {
			continue
		}
		group := []string{first}
		seen[first] = true
		for i := 0; i < len(group); i++ {
			for _, id := range links[group[i]] {
				if !seen[id] {
					seen[id] = true
					group = append(group, id)
				}
			}
		}
		out = append(out, group)
	}
	return out
}
