package store

import (
	"database/sql"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Only queued runs wait on dependencies. A running, paused or missing
// prerequisite is an endpoint, even if it has historical dependencies.
type waitGraph map[string][]string

func dependencyGraph(queue []queuedRun, done map[string]bool) waitGraph {
	g := waitGraph{}
	for _, q := range queue {
		var deps []string
		decodeJSON(q.deps, &deps)
		for _, d := range deps {
			if !done[d] && !slices.Contains(g[q.task], d) {
				g[q.task] = append(g[q.task], d)
			}
		}
	}
	return g
}

// Expand a shared suffix once, keeping all incoming edges. Only a return
// to the active path closes a cycle (a diamond does not).
func (g waitGraph) reason(task string) string {
	var b strings.Builder
	b.WriteString("依赖 ")
	seen, active := map[string]bool{}, map[string]bool{task: true}
	cyclic := false
	var visit func(string)
	visit = func(id string) {
		b.WriteString(id)
		if active[id] {
			cyclic = true
			b.WriteString("（循环）")
			return
		}
		if seen[id] || len(g[id]) == 0 {
			return
		}
		seen[id], active[id] = true, true
		b.WriteString(" → ")
		if len(g[id]) > 1 {
			b.WriteString("（")
		}
		for i, d := range g[id] {
			if i > 0 {
				b.WriteString("、")
			}
			visit(d)
		}
		if len(g[id]) > 1 {
			b.WriteString("）")
		}
		delete(active, id)
	}
	for i, d := range g[task] {
		if i > 0 {
			b.WriteString("、")
		}
		visit(d)
	}
	if cyclic {
		b.WriteString("，需先解除循环依赖")
	} else {
		b.WriteString("，完成后自动重试")
	}
	return b.String()
}

func (g waitGraph) reverse() waitGraph {
	reverse := waitGraph{}
	for id, deps := range g {
		for _, d := range deps {
			reverse[d] = append(reverse[d], id)
		}
	}
	return reverse
}

// The immediate notice already explains the wait for downstream tasks.
// Don't follow it with a generic project stall or one chat per waiter.
func (g waitGraph) announced(tx *sql.Tx, project string) (map[string]bool, error) {
	var raw string
	if err := tx.QueryRow("SELECT alerts FROM dependency_watch WHERE project_id=?", project).Scan(&raw); err != nil {
		return nil, err
	}
	var alerts map[string]string
	decodeJSON(raw, &alerts)
	if len(alerts) == 0 {
		return nil, nil
	}
	reverse := g.reverse()
	covered := map[string]bool{}
	var mark func(string)
	mark = func(id string) {
		if covered[id] {
			return
		}
		covered[id] = true
		for _, next := range reverse[id] {
			mark(next)
		}
	}
	for _, id := range alerts {
		mark(id)
	}
	return covered, nil
}

// Kosaraju's two passes isolate exactly the tasks on cycles, excluding
// incoming tails. Sorted membership is stable across queue reordering.
func (g waitGraph) cycles(reverse waitGraph) [][]string {
	seen := map[string]bool{}
	var walk func(waitGraph, string, *[]string)
	walk = func(edges waitGraph, id string, order *[]string) {
		if seen[id] {
			return
		}
		seen[id] = true
		for _, d := range edges[id] {
			walk(edges, d, order)
		}
		*order = append(*order, id)
	}
	var order []string
	for id := range g {
		walk(g, id, &order)
	}
	clear(seen)
	var cycles [][]string
	for _, id := range slices.Backward(order) {
		if seen[id] {
			continue
		}
		var group []string
		walk(reverse, id, &group)
		if len(group) > 1 || slices.Contains(g[id], id) {
			slices.Sort(group)
			cycles = append(cycles, group)
		}
	}
	return cycles
}

func dependencyAlerts(tx *sql.Tx, project string) (map[string]chatLine, error) {
	alerts := map[string]chatLine{}
	// A project without dependencies has no wait graph. Skip reading and
	// sorting its full dispatch queue after every claim.
	var hasDeps bool
	err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM tasks WHERE project_id=? AND deps<>'[]')", project).Scan(&hasDeps)
	if err != nil || !hasDeps {
		return alerts, err
	}
	queue, err := queuedRuns(tx, project)
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(queue, func(q queuedRun) bool { return q.deps != "[]" }) {
		return alerts, nil
	}
	done, err := taskCompletion(tx, project)
	if err != nil {
		return nil, err
	}
	g := dependencyGraph(queue, done)
	waiters := g.reverse()
	for _, ids := range g.cycles(waiters) {
		members := strings.Join(ids, "、")
		line := chatLine{
			TaskID: ids[0],
			Text:   "我发现 " + members + " 形成循环依赖，需要 PM 调整前置任务。",
			Detail: ids[0] + " " + g.reason(ids[0]),
		}
		if !short(members) {
			line.Text = fmt.Sprintf("我发现 %s 等 %d 个任务形成循环依赖，需要 PM 调整前置任务。", ids[0], len(ids))
			line.Detail = "环上的任务有 " + members + "。\n" + line.Detail
		}
		alerts["cycle:"+members] = line
	}
	// Check role and size independently of current space, slot and engine
	// availability. An explicit reassignment pins the bot and skips levels.
	for _, q := range queue {
		direct := waiters[q.task]
		if len(direct) == 0 || len(g[q.task]) != 0 || q.pinned || !agentRun(q.kind) {
			continue
		}
		pool, err := inspectPool(tx, project, q.kind, q.size)
		if err != nil {
			return nil, err
		}
		if len(pool.names) > 0 {
			continue
		}
		size := firstNonEmpty(q.size, "medium")
		level := map[string]string{"small": "小", "large": "大", "medium": "中"}[size]
		action := "需要 PM 决定如何补充人手"
		slices.Sort(direct)
		detail := strings.Join(direct, "、") + " 正在等 " + q.task + " 完成。"
		if len(pool.manual) > 0 {
			action = "需要 PM 决定是否手动改派给 " + pool.manual[0]
			detail += "\n同角色、已启用但未勾选该难度的 bot 有 " + strings.Join(pool.manual, "、") + "，也可以在 bot 详情里调整接单难度。"
		}
		text := fmt.Sprintf("我查到 %s 的难度为「%s」，没有接这个难度的 bot，%s。", q.task, level, action)
		alerts["level:"+q.task+":"+size] = chatLine{TaskID: q.task, Text: text, Detail: detail}
	}
	return alerts, nil
}

// Publish in the same transaction as the change, without waiting for the
// periodic project-wide stall check or for unrelated runs to finish.
func checkDependencyChanges(tx *sql.Tx, now int64) (bool, error) {
	rows, err := tx.Query("SELECT project_id, alerts FROM dependency_watch WHERE dirty=1 AND project_id<>?", UnknownProject) // nobody reads alerts of unknown tasks
	if err != nil {
		return false, err
	}
	pending := map[string]string{}
	for rows.Next() {
		var project, raw string
		if err := rows.Scan(&project, &raw); err != nil {
			rows.Close()
			return false, err
		}
		pending[project] = raw
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return false, err
	}
	posted := false
	for project, raw := range pending {
		var old map[string]string
		decodeJSON(raw, &old)
		alerts, err := dependencyAlerts(tx, project)
		if err != nil {
			return false, err
		}
		current := map[string]string{}
		active := map[string]bool{}
		for _, key := range slices.Sorted(maps.Keys(alerts)) {
			line := alerts[key]
			current[key] = line.TaskID
			active[line.TaskID] = true
			if _, ok := old[key]; ok {
				continue
			}
			if err := postPMAlert(tx, now, project, line); err != nil {
				return false, err
			}
			posted = true
		}
		for key, id := range old {
			if active[id] {
				continue
			}
			text := "我复查了 " + id + "，它已不再因接单难度阻塞等待链。"
			if strings.HasPrefix(key, "cycle:") {
				text = "我复查了 " + id + "，原来的循环等待已解除。"
			}
			if err := postPMProactive(tx, now, project, text, "", id); err != nil {
				return false, err
			}
			posted = true
		}
		if _, err := tx.Exec("UPDATE dependency_watch SET dirty=0,alerts=? WHERE project_id=?", encodeJSON(current), project); err != nil {
			return false, err
		}
	}
	return posted, nil
}
