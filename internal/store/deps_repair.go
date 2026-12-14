package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Repairing dependencies that name no task. New tasks are resolved when created (deps.go); tasks
// stored before that, or with a placeholder the migration would not guess (T-new-1), would otherwise
// wait forever. The patrol repairs them; PM (and the person) can set a task's deps with SetDeps.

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
			ancestors, err := taskAncestors(tx, r.parent)
			if err != nil {
				return err
			}
			if err := ancestors.validate(r.id, out); err != nil {
				// Leave unsafe repairs untouched without blocking patrol for other tasks.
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
			out = append(out, d)
		}
		ancestors, err := taskAncestors(tx, t.ParentID)
		if err != nil {
			return err
		}
		if err := ancestors.validate(taskID, out); err != nil {
			return err
		}
		for _, d := range out {
			if !taskInProject(tx, t.ProjectID, d) {
				return fail(400, "INVALID", "%s 不是这个项目里的另一个任务", d)
			}
			if dependsOn(tx, d, taskID, map[string]bool{}) {
				return fail(400, "INVALID", "%s 已经（间接）依赖 %s，会形成循环", d, taskID)
			}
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
