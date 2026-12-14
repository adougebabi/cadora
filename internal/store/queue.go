package store

import (
	"cmp"
	"database/sql"
	"slices"
	"strings"

	"cadora/internal/model"
)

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

type queued struct {
	id, priority   string
	group, created int64
	manual         bool
}

// queueTx returns the project's open tasks in queue order, leaving out skip.
func queueTx(tx *sql.Tx, projectID, skip string) ([]queued, error) {
	rows, err := tx.Query(`SELECT id, priority, queue_manual, rowid,
		MIN(rowid) OVER (PARTITION BY priority, COALESCE(NULLIF(parent_id,''),id))
		FROM tasks WHERE project_id=? AND id<>? AND `+openTaskCond+` ORDER BY queue_pos=0, queue_pos, id`, projectID, skip)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []queued
	for rows.Next() {
		var q queued
		if err := rows.Scan(&q.id, &q.priority, &q.manual, &q.created, &q.group); err != nil {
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
	return reorderQueue(tx, projectID)
}

// Keep manually moved rows in their slots. A newly inserted row has position
// zero, so omit it when determining existing slots and append it before sorting.
func reorderQueue(tx *sql.Tx, projectID string) error {
	order, err := queueTx(tx, projectID, "")
	if err != nil {
		return err
	}
	auto := make([]queued, 0, len(order))
	for _, q := range order {
		if !q.manual {
			auto = append(auto, q)
		}
	}
	slices.SortFunc(auto, func(a, b queued) int {
		return cmp.Or(
			cmp.Compare(priorityRank[a.priority], priorityRank[b.priority]),
			cmp.Compare(a.group, b.group),
			cmp.Compare(a.created, b.created),
		)
	})
	for i, q := range order {
		if !q.manual {
			order[i], auto = auto[0], auto[1:]
		}
	}
	return renumber(tx, order)
}

func reorderProjects(tx *sql.Tx) error {
	rows, err := tx.Query("SELECT DISTINCT project_id FROM tasks WHERE " + openTaskCond)
	if err != nil {
		return err
	}
	defer rows.Close()
	var projects []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return err
		}
		projects = append(projects, id)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range projects {
		if err := reorderQueue(tx, id); err != nil {
			return err
		}
	}
	return nil
}

// QueueEntry is one task in a project's queue.
type QueueEntry struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	State       string   `json:"state"`
	Kind        string   `json:"kind"`
	Priority    string   `json:"priority"`
	Size        string   `json:"size"`
	Labels      []string `json:"labels"`
	QueuePos    int      `json:"queuePos"`
	QueueReason string   `json:"queueReason,omitempty"`
	QueueWait   string   `json:"queueWait,omitempty"`
	QueueRank   int      `json:"queueRank,omitempty"`
	Waiting     string   `json:"waiting,omitempty"`
}

// Queue preserves board positions for moves. Holds follow the active section
// and have no dispatch rank until their dependencies or quota recover.
func (s *Store) Queue(projectID string) ([]QueueEntry, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query("SELECT id, title, state, kind, priority, size, labels, parked_reason FROM tasks WHERE project_id=? AND "+openTaskCond+" ORDER BY queue_pos, id", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var tasks []model.Task
	for rows.Next() {
		var t model.Task
		var labels string
		if err := rows.Scan(&t.ID, &t.Title, &t.State, &t.Kind, &t.Priority, &t.Size, &labels, &t.ParkedReason); err != nil {
			return nil, err
		}
		decodeJSON(labels, &t.Labels)
		t.QueuePos = len(tasks) + 1
		tasks = append(tasks, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	s.fillWaiting(projectID, tasks)
	active := make([]QueueEntry, 0, len(tasks))
	var held []QueueEntry
	for _, t := range tasks {
		e := QueueEntry{
			ID: t.ID, Title: t.Title, State: t.State, Kind: t.Kind, Priority: t.Priority,
			Size: t.Size, Labels: orEmpty(t.Labels), QueuePos: t.QueuePos, QueueReason: t.QueueReason,
			QueueWait: t.QueueWait, QueueRank: t.QueueRank, Waiting: t.Waiting,
		}
		if t.QueueWait != "" {
			e.Waiting = firstNonEmpty(t.Waiting, t.ParkedReason)
			held = append(held, e)
		} else {
			active = append(active, e)
		}
	}
	return append(active, held...), nil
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
		if _, err := tx.Exec("UPDATE tasks SET queue_manual=1 WHERE id=?", taskID); err != nil {
			return err
		}
		return renumber(tx, insertAt(order, min(to-1, len(order)), queued{id: taskID}))
	})
	if err != nil {
		return nil, err
	}
	return s.Queue(projectID)
}

// TaskPatch replaces the given fields. Priority and parent edits re-sort automatic positions.
type TaskPatch struct {
	Areas    *[]string `json:"areas"`
	Platform *string   `json:"platform"`
	ParentID *string   `json:"parentId"` // Empty detaches the task.
	Priority *string   `json:"priority"`
	Size     *string   `json:"size"`
	Labels   *[]string `json:"labels"`
	// BotID reassigns the task to that bot (and keeps it there); "auto" hands it back to the bot pool.
	BotID *string `json:"botId"`
	// APIInstanceID pins the task to one API engine instance of its bot's API engine (T-266), with BotID
	// or on its own; 0 lets it run on whichever instance can take it.
	APIInstanceID *int64 `json:"apiInstanceId"`
}

func (s *Store) UpdateTask(taskID string, p TaskPatch) (*model.Task, error) {
	if p.BotID != nil || p.APIInstanceID != nil {
		if p.BotID != nil && *p.BotID == "auto" {
			if err := s.unpinTask(taskID, "user"); err != nil {
				return nil, err
			}
			if p.APIInstanceID != nil {
				return nil, fail(400, "INVALID", "交回 bot 池时不能同时指定 API 引擎实例")
			}
		} else {
			botID := ""
			if p.BotID != nil {
				botID = *p.BotID
			} else {
				t, err := s.Task(taskID)
				if err != nil {
					return nil, err
				}
				botID = t.BotID
			}
			if _, err := s.reassignTask(taskID, botID, "user", p.APIInstanceID); err != nil {
				return nil, err
			}
		}
		if p.Priority == nil && p.Size == nil && p.Labels == nil && p.Areas == nil && p.Platform == nil && p.ParentID == nil {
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
				if err := (ancestorIDs{parent: true}).validate(taskID, t.Deps); err != nil {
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
		if p.Labels != nil || p.Areas != nil || p.Platform != nil {
			if err := updateScope(tx, t, p); err != nil {
				return err
			}
		}
		if p.ParentID != nil || p.Priority != nil {
			return reorderQueue(tx, t.ProjectID)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Task(taskID)
}
