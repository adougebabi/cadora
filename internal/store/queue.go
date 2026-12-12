package store

import (
	"database/sql"
	"strings"

	"cadora/internal/model"
)

// The queue: each project's open tasks (not done, not canceled) in the order they should run.
//
// A new task enters in front of the other open tasks with the same priority (or, when there are none,
// in front of the first lower-priority one; else at the end). Priority is used only then: after that the
// order changes only through MoveTask (dragging, pinning to the top, PM moving a task up), and nothing
// re-sorts it by priority again.

var priorityRank = map[string]int{"high": 0, "medium": 1, "low": 2}

var validSizes = map[string]bool{"small": true, "medium": true, "large": true}

// openTaskCond selects the tasks that are in the queue.
const openTaskCond = "kind<>'parent' AND state NOT IN ('done','canceled')"

// queuePosCol is a task's 1-based place among its project's open tasks (0 when it is not in the queue).
const queuePosCol = "CASE WHEN tasks.kind='parent' OR tasks.state IN ('done','canceled') THEN 0 ELSE (SELECT COUNT(*)+1 FROM tasks q WHERE q.project_id=tasks.project_id" +
	" AND q.kind<>'parent' AND q.state NOT IN ('done','canceled') AND (q.queue_pos<tasks.queue_pos OR (q.queue_pos=tasks.queue_pos AND q.id<tasks.id))) END"

// normPriority and normSize fill in the default (medium) and reject anything else.
func normPriority(p string) (string, error) {
	p = strings.ToLower(strings.TrimSpace(p))
	if p == "" {
		return "medium", nil
	}
	if _, ok := priorityRank[p]; !ok {
		return "", fail(400, "INVALID", "priority must be high, medium or low")
	}
	return p, nil
}

func normSize(v string) (string, error) {
	v = strings.ToLower(strings.TrimSpace(v))
	if v == "" {
		return "medium", nil
	}
	if !validSizes[v] {
		return "", fail(400, "INVALID", "size must be small, medium or large")
	}
	return v, nil
}

type queued struct{ id, priority string }

// queueTx returns the project's open tasks in queue order, leaving out skip.
func queueTx(tx *sql.Tx, projectID, skip string) ([]queued, error) {
	rows, err := tx.Query("SELECT id, priority FROM tasks WHERE project_id=? AND id<>? AND "+openTaskCond+" ORDER BY queue_pos, id", projectID, skip)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []queued
	for rows.Next() {
		var q queued
		if err := rows.Scan(&q.id, &q.priority); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

// renumber stores the order as positions 1..n.
func renumber(tx *sql.Tx, order []queued) error {
	for i, q := range order {
		if _, err := tx.Exec("UPDATE tasks SET queue_pos=? WHERE id=? AND queue_pos<>?", i+1, q.id, i+1); err != nil {
			return err
		}
	}
	return nil
}

func insertAt(order []queued, i int, q queued) []queued {
	order = append(order, queued{})
	copy(order[i+1:], order[i:])
	order[i] = q
	return order
}

// enqueue sets a newly inserted task's priority and size and puts it in its project's queue.
func enqueue(tx *sql.Tx, taskID, priority, size string) error {
	var projectID string
	if err := tx.QueryRow("SELECT project_id FROM tasks WHERE id=?", taskID).Scan(&projectID); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE tasks SET priority=?, size=? WHERE id=?", priority, size, taskID); err != nil {
		return err
	}
	order, err := queueTx(tx, projectID, taskID)
	if err != nil {
		return err
	}
	return renumber(tx, insertAt(order, entryIndex(order, priority), queued{taskID, priority}))
}

// entryIndex is where a new task of this priority enters: before the first task of the same priority,
// else before the first lower-priority task, else at the end.
func entryIndex(order []queued, priority string) int {
	rank := priorityRank[priority]
	lower := -1
	for i, q := range order {
		if q.priority == priority {
			return i
		}
		if lower < 0 && priorityRank[q.priority] > rank {
			lower = i
		}
	}
	if lower >= 0 {
		return lower
	}
	return len(order)
}

// QueueEntry is one task in a project's queue.
type QueueEntry struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	State     string   `json:"state"`
	Kind      string   `json:"kind"`
	Priority  string   `json:"priority"`
	Size      string   `json:"size"`
	Labels    []string `json:"labels"`
	QueuePos  int      `json:"queuePos"`
	QueueRank int      `json:"queueRank,omitempty"`
	Waiting   string   `json:"waiting,omitempty"`
}

// Queue lists a project's open tasks in the order they run.
func (s *Store) Queue(projectID string) ([]QueueEntry, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query("SELECT id, title, state, kind, priority, size, labels FROM tasks WHERE project_id=? AND "+openTaskCond+" ORDER BY queue_pos, id", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []QueueEntry{}
	for rows.Next() {
		var e QueueEntry
		var labels string
		if err := rows.Scan(&e.ID, &e.Title, &e.State, &e.Kind, &e.Priority, &e.Size, &labels); err != nil {
			return nil, err
		}
		decodeJSON(labels, &e.Labels)
		e.Labels = orEmpty(e.Labels)
		e.QueuePos = len(out) + 1
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	snapshot := s.waitReasons(projectID)
	for i := range out {
		out[i].Waiting = snapshot.reasons[out[i].ID]
		out[i].QueueRank = snapshot.ranks[out[i].ID]
	}
	return out, nil
}

// MoveTask puts an open task at place `to` (1-based; 1 is the front) of its project's queue. A place past
// the end moves it to the end. The other tasks keep their order. It returns the whole queue afterwards.
func (s *Store) MoveTask(taskID string, to int) ([]QueueEntry, error) {
	if to < 1 {
		return nil, fail(400, "INVALID", "position must be 1 or more")
	}
	var projectID string
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.Kind == "parent" {
			return fail(409, "STATE", "%s 是需求容器，请操作子任务", t.ID)
		}
		if t.State == "done" || t.State == "canceled" {
			return fail(409, "STATE", "task %s is %s and no longer in the queue", taskID, t.State)
		}
		projectID = t.ProjectID
		order, err := queueTx(tx, projectID, taskID)
		if err != nil {
			return err
		}
		return renumber(tx, insertAt(order, min(to-1, len(order)), queued{taskID, t.Priority}))
	})
	if err != nil {
		return nil, err
	}
	return s.Queue(projectID)
}

// TaskPatch changes a task's priority, size or labels. It does not move the task: the queue order stays as
// it is. Labels, when given, replace the task's labels ([] clears them).
type TaskPatch struct {
	ParentID *string   `json:"parentId"` // Empty detaches the task.
	Priority *string   `json:"priority"`
	Size     *string   `json:"size"`
	Labels   *[]string `json:"labels"`
	// BotID reassigns the task to that bot (and keeps it there); "auto" hands it back to the bot pool.
	BotID *string `json:"botId"`
}

func (s *Store) UpdateTask(taskID string, p TaskPatch) (*model.Task, error) {
	if p.BotID != nil {
		if *p.BotID == "auto" {
			if err := s.unpinTask(taskID, "user"); err != nil {
				return nil, err
			}
		} else if _, err := s.reassignTask(taskID, *p.BotID, "user"); err != nil {
			return nil, err
		}
		if p.Priority == nil && p.Size == nil && p.Labels == nil && p.ParentID == nil {
			return s.Task(taskID)
		}
	}
	err := s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if p.ParentID != nil {
			parent := strings.TrimSpace(*p.ParentID)
			if parent != "" {
				if err := validateParent(tx, t.ProjectID, parent); err != nil {
					return err
				}
				var hasChildren bool
				if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM tasks WHERE parent_id=?)", taskID).Scan(&hasChildren); err != nil {
					return err
				}
				if parent == taskID || hasChildren || t.Kind == "parent" {
					return fail(400, "INVALID", "cannot nest a parent or link a task to itself")
				}
			}
			if _, err := tx.Exec("UPDATE tasks SET parent_id=?,updated=? WHERE id=?", parent, s.now(), taskID); err != nil {
				return err
			}
			if parent != "" {
				if ok, err := adoptAsContainer(tx, s.now(), parent); err != nil {
					return err
				} else if ok {
					if err := say(tx, s.now(), t.ProjectID, "pm", adoptLine(parent)); err != nil {
						return err
					}
				}
			}
		}
		if p.Priority != nil {
			v, err := normPriority(*p.Priority)
			if err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE tasks SET priority=? WHERE id=?", v, taskID); err != nil {
				return err
			}
		}
		if p.Size != nil {
			v, err := normSize(*p.Size)
			if err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE tasks SET size=? WHERE id=?", v, taskID); err != nil {
				return err
			}
		}
		if p.Labels != nil {
			v, err := normLabels(*p.Labels)
			if err != nil {
				return err
			}
			if err := setLabels(tx, taskID, v); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Task(taskID)
}
