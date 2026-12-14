package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Dependencies must name real tasks. A model writing one batch of tasks does not know the new ids yet,
// so it tends to write a sibling's title or a placeholder (T-new-1, #2). Those are resolved when the batch
// is created; anything else that names no task is refused, since a dependency on nothing waits forever.
// Tasks already stuck on such a dependency are repaired by the patrol (RepairDanglingDeps).

// depPlaceholderRE matches a reference to the N-th task of the same batch.
var depPlaceholderRE = regexp.MustCompile(`(?i)^(?:#|T-new-?|new-?|任务|第)?(\d+)(?:个)?$`)

type depSibling struct{ id, title string }

func normTitle(s string) string {
	s = strings.Trim(strings.TrimSpace(s), "「」\"'“”")
	return strings.Join(strings.Fields(s), " ")
}

func taskInProject(q queryer, projectID, id string) bool {
	var one int
	return q.QueryRow("SELECT 1 FROM tasks WHERE id=? AND project_id=?", id, projectID).Scan(&one) == nil
}

// uniqueTitle is the one open-or-done (not canceled) task of the project with this title.
func uniqueTitle(q *sql.Tx, projectID, title, self string) string {
	rows, err := q.Query("SELECT id, title FROM tasks WHERE project_id=? AND state<>'canceled' AND kind<>'parent' AND id<>?", projectID, self)
	if err != nil {
		return ""
	}
	defer rows.Close()
	found := ""
	for rows.Next() {
		var id, t string
		rows.Scan(&id, &t)
		if normTitle(t) == title {
			if found != "" {
				return ""
			}
			found = id
		}
	}
	return found
}

// resolveDep maps one reference to a task id: an existing task, the N-th of the batch, or a title.
func resolveDep(q *sql.Tx, projectID, ref, self string, batch []depSibling) string {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return ""
	}
	if taskInProject(q, projectID, ref) {
		return ref
	}
	if m := depPlaceholderRE.FindStringSubmatch(ref); m != nil && len(batch) > 0 {
		if n, _ := strconv.Atoi(m[1]); n >= 1 && n <= len(batch) && batch[n-1].id != self {
			return batch[n-1].id
		}
	}
	title := normTitle(ref)
	for _, b := range batch {
		if b.id != self && normTitle(b.title) == title {
			return b.id
		}
	}
	return uniqueTitle(q, projectID, title, self)
}

// resolveBatchDeps rewrites the deps of a just-inserted batch to real ids, or refuses the batch.
func resolveBatchDeps(tx *sql.Tx, projectID string, batch []depSibling) error {
	var bad []string
	for _, b := range batch {
		var raw string
		if err := tx.QueryRow("SELECT deps FROM tasks WHERE id=?", b.id).Scan(&raw); err != nil {
			return err
		}
		var deps []string
		decodeJSON(raw, &deps)
		out := []string{}
		changed := false
		for _, d := range deps {
			id := resolveDep(tx, projectID, d, b.id, batch)
			if id == "" {
				if d == b.id || strings.TrimSpace(d) == "" {
					changed = true
					continue
				}
				bad = append(bad, fmt.Sprintf("「%s」的依赖「%s」", b.title, d))
				continue
			}
			changed = changed || id != d
			if id != b.id && !slices.Contains(out, id) {
				out = append(out, id)
			} else {
				changed = true
			}
		}
		if changed {
			if _, err := tx.Exec("UPDATE tasks SET deps=? WHERE id=?", encodeJSON(out), b.id); err != nil {
				return err
			}
		}
	}
	if len(bad) > 0 {
		return fail(400, "INVALID", "%s 对不上任何任务。deps 填已有任务的编号（如 T-12）；同一批里的任务写它在 tasks 里的序号（#1、#2）或它的标题", strings.Join(bad, "、"))
	}
	return nil
}

// DepRepair is one dependency the patrol rewrote.
type DepRepair struct {
	TaskID string
	Ref    string   // what was written
	Now    []string // what it depends on instead (empty: dropped)
}

// RepairDanglingDeps fixes open tasks whose deps name no task. A title is matched to its task; a batch
// placeholder (T-new-1, #2) becomes the earlier open tasks of the same parent, which keeps the order safe
// without guessing which one was meant; anything else is dropped, since it can never be met.
func (s *Store) RepairDanglingDeps(projectID string) ([]DepRepair, error) {
	var fixed []DepRepair
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		rows, err := tx.Query("SELECT id, parent_id, deps FROM tasks WHERE project_id=? AND state NOT IN ('done','canceled') AND deps NOT IN ('','[]','null')", projectID)
		if err != nil {
			return err
		}
		type row struct{ id, parent, deps string }
		var all []row
		for rows.Next() {
			var r row
			rows.Scan(&r.id, &r.parent, &r.deps)
			all = append(all, r)
		}
		rows.Close()
		for _, r := range all {
			var deps []string
			decodeJSON(r.deps, &deps)
			var siblings []depSibling
			if r.parent != "" {
				srows, err := tx.Query("SELECT id, title FROM tasks WHERE parent_id=? AND kind='dev' AND state<>'canceled' ORDER BY CAST(substr(id,3) AS INTEGER)", r.parent)
				if err != nil {
					return err
				}
				for srows.Next() {
					var b depSibling
					srows.Scan(&b.id, &b.title)
					siblings = append(siblings, b)
				}
				srows.Close()
			}
			out := []string{}
			var reps []DepRepair
			for _, d := range deps {
				if taskInProject(tx, projectID, d) {
					if !slices.Contains(out, d) {
						out = append(out, d)
					}
					continue
				}
				rep := DepRepair{TaskID: r.id, Ref: d}
				title := normTitle(d)
				id := ""
				for _, b := range siblings {
					if b.id != r.id && normTitle(b.title) == title {
						id = b.id
					}
				}
				if id == "" {
					id = uniqueTitle(tx, projectID, title, r.id)
				}
				switch {
				case id != "":
					rep.Now = []string{id}
				case depPlaceholderRE.MatchString(strings.TrimSpace(d)):
					for _, b := range siblings {
						if taskNum(b.id) < taskNum(r.id) {
							rep.Now = append(rep.Now, b.id)
						}
					}
				}
				for _, x := range rep.Now {
					if !slices.Contains(out, x) {
						out = append(out, x)
					}
				}
				reps = append(reps, rep)
			}
			if len(reps) == 0 {
				continue
			}
			if _, err := tx.Exec("UPDATE tasks SET deps=?, updated=? WHERE id=?", encodeJSON(out), s.now(), r.id); err != nil {
				return err
			}
			fixed = append(fixed, reps...)
		}
		if len(fixed) == 0 {
			return nil
		}
		var lines []string
		for _, f := range fixed {
			if len(f.Now) == 0 {
				lines = append(lines, fmt.Sprintf("- %s：依赖「%s」对不上任何任务，去掉了", f.TaskID, f.Ref))
			} else {
				lines = append(lines, fmt.Sprintf("- %s：依赖「%s」改成 %s", f.TaskID, f.Ref, strings.Join(f.Now, "、")))
			}
		}
		tasks := map[string]bool{}
		for _, f := range fixed {
			tasks[f.TaskID] = true
		}
		text := fmt.Sprintf("我查到 %d 个任务的依赖写的是标题或占位编号，对不上真实任务，一直排不上；已经改好，它们会按顺序开工。", len(tasks))
		return postPMProactive(tx, s.now(), projectID, text, strings.Join(lines, "\n"), fixed[0].TaskID)
	})
	if err == nil && len(fixed) > 0 {
		s.signalQueueChange()
	}
	return fixed, err
}

func taskNum(id string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(id, "T-"))
	return n
}

// SetDeps replaces an open task's dependencies (real task ids of the project, no cycles).
func (s *Store) SetDeps(taskID string, deps []string) error {
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.State == "done" || t.State == "canceled" {
			return fail(409, "STATE", "task %s is %s", taskID, t.State)
		}
		out := []string{}
		for _, d := range deps {
			d = strings.TrimSpace(d)
			if d == "" || slices.Contains(out, d) {
				continue
			}
			if d == taskID || !taskInProject(tx, t.ProjectID, d) {
				return fail(400, "INVALID", "%s 不是这个项目里的另一个任务", d)
			}
			if dependsOn(tx, d, taskID, map[string]bool{}) {
				return fail(400, "INVALID", "%s 已经（间接）依赖 %s，会形成循环", d, taskID)
			}
			out = append(out, d)
		}
		_, err = tx.Exec("UPDATE tasks SET deps=?, updated=? WHERE id=?", encodeJSON(out), s.now(), taskID)
		return err
	})
	if err == nil {
		s.signalQueueChange()
	}
	return err
}

// dependsOn reports whether from waits (directly or through others) on target.
func dependsOn(q queryer, from, target string, seen map[string]bool) bool {
	if seen[from] {
		return false
	}
	seen[from] = true
	var raw string
	if q.QueryRow("SELECT deps FROM tasks WHERE id=?", from).Scan(&raw) != nil {
		return false
	}
	var deps []string
	decodeJSON(raw, &deps)
	for _, d := range deps {
		if d == target || dependsOn(q, d, target, seen) {
			return true
		}
	}
	return false
}
