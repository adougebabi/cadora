package store

import (
	"database/sql"
	"strings"
)

// Dependencies are stored as task IDs only. The scheduler looks prerequisites
// up by ID, so a title stored in deps never resolves and blocks the task (and
// everything waiting on it) forever. Callers such as PM may name a dependency
// by title, often a sibling from the same dispatch whose ID is not known yet;
// resolveDeps turns each entry into an ID or rejects the whole request.

// depIndex maps the project's tasks by ID and by exact title.
type depIndex struct {
	ancestors       ancestorIDs
	filterAncestors bool
	ids             map[string]bool
	titles          map[string][]string
}

func loadDepIndex(tx *sql.Tx, projectID string) (*depIndex, error) {
	idx := &depIndex{ids: map[string]bool{}, titles: map[string][]string{}}
	rows, err := tx.Query("SELECT id, title FROM tasks WHERE project_id=? ORDER BY id", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, title string
		if err := rows.Scan(&id, &title); err != nil {
			return nil, err
		}
		idx.add(id, title)
	}
	return idx, rows.Err()
}

func (idx *depIndex) add(id, title string) {
	idx.ids[id] = true
	title = strings.TrimSpace(title)
	if title != "" {
		idx.titles[title] = append(idx.titles[title], id)
	}
}

// resolve returns the ID for one dependency entry: an existing task ID as is,
// otherwise the only task whose title matches exactly. No match or several
// matches fail, naming the entry, so nothing is guessed.
func (idx *depIndex) resolve(dep string) (string, error) {
	d := strings.TrimSpace(dep)
	if d == "" {
		return "", fail(400, "INVALID_DEP", "依赖「%s」是空的，请填任务编号", dep)
	}
	if idx.ids[d] {
		return d, nil
	}
	switch ids := idx.titles[d]; len(ids) {
	case 1:
		return ids[0], nil
	case 0:
		return "", fail(400, "INVALID_DEP", "依赖「%s」解析不到：没有这个编号，也没有标题完全一致的任务；请改成已有任务的编号（同批任务只能依赖排在它前面的任务），任务没有创建", d)
	default:
		return "", fail(400, "INVALID_DEP", "依赖「%s」解析不到：有 %d 个任务同名（%s），请改成任务编号，任务没有创建", d, len(ids), strings.Join(ids, "、"))
	}
}

// resolveDeps maps every entry to a task ID, dropping duplicates. The first
// unresolvable entry fails the request; the caller's transaction rolls back.
func (idx *depIndex) resolveDeps(deps []string) ([]string, error) {
	out := make([]string, 0, len(deps))
	seen := map[string]bool{}
	for _, dep := range deps {
		id, err := idx.resolve(dep)
		if err != nil {
			return nil, err
		}
		if idx.filterAncestors && idx.ancestors[id] {
			continue
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, nil
}

// Follow the stored chain even for imported hierarchies deeper than the UI permits.
type ancestorIDs map[string]bool

func taskAncestors(tx *sql.Tx, parent string) (ancestorIDs, error) {
	ids := ancestorIDs{}
	for parent != "" && !ids[parent] {
		ids[parent] = true
		if err := tx.QueryRow("SELECT parent_id FROM tasks WHERE id=?", parent).Scan(&parent); err != nil {
			return nil, err
		}
	}
	return ids, nil
}

func (ids ancestorIDs) validate(taskID string, deps []string) error {
	for _, id := range deps {
		if id == taskID {
			return fail(400, "INVALID_DEP", "任务 %s 不能依赖自己。", taskID)
		}
		if ids[id] {
			return fail(400, "INVALID_DEP", "任务 %s 不能依赖自己的父任务或祖先任务 %s。", taskID, id)
		}
	}
	return nil
}
