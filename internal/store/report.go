package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

// ---------- reporting back: what came of the person's message (design §7.6) ----------

// SetTaskOrigin records the message (and conversation) a task came from. PM reports back there when
// the task ends. Tasks of another project are left alone.
func (s *Store) SetTaskOrigin(projectID string, taskIDs []string, conversation, messageID string) error {
	if conversation == "" || messageID == "" || len(taskIDs) == 0 {
		return nil
	}
	return s.write(nil, func(tx *sql.Tx) error {
		return setTaskOrigin(tx, projectID, taskIDs, conversation, messageID)
	})
}

func setTaskOrigin(tx *sql.Tx, projectID string, taskIDs []string, conversation, messageID string) error {
	if conversation == "" || messageID == "" {
		return nil
	}
	for _, id := range taskIDs {
		if _, err := tx.Exec("UPDATE tasks SET origin_conv=?, origin_msg=?, reported='' WHERE id=? AND project_id=?", conversation, messageID, id, projectID); err != nil {
			return err
		}
	}
	return nil
}

// Report is one task outcome PM should tell the person about.
type Report struct {
	TaskID       string
	ProjectID    string
	Conversation string
	MessageID    string
	// Key is what is being reported: done, parked, canceled or decision:<id>. It is stored once reported,
	// so the same outcome is told only once (a task that resumes and ends again is told again).
	Key string
}

// PendingReports lists task outcomes not yet reported to the person. Completion is reported once at the
// top: a sub-task's "done" waits for its parent (when the parent carries the origin too); a sub-task that stops or needs a decision is reported
// itself, since the person has to act on it. A container whose sub-tasks were canceled or stopped is
// reported once per set of such sub-tasks (key "children:…"), with each one and why, so PM can ask the person
// what to do; the container stays in progress meanwhile (T-138).
func (s *Store) PendingReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.origin_conv, t.origin_msg, t.state, t.kind, t.parent_id, t.reported,
		COALESCE((SELECT d.id FROM decisions d WHERE d.task_id=t.id AND d.state='open' AND d.report_key='' ORDER BY d.created DESC LIMIT 1), ''),
		COALESCE((SELECT p.origin_msg FROM tasks p WHERE p.id=t.parent_id), ''),
		COALESCE((SELECT p.kind FROM tasks p WHERE p.id=t.parent_id), ''),
		CASE WHEN t.kind='parent' AND t.state NOT IN ('done','canceled') THEN COALESCE((SELECT group_concat(c.id || '=' || c.state, ',')
			FROM (SELECT id, state FROM tasks WHERE parent_id=t.id AND state IN ('canceled','parked')
				AND NOT EXISTS(SELECT 1 FROM json_each(tasks.flags) WHERE value='pm_triage') ORDER BY id) c), '') ELSE '' END,
		EXISTS(SELECT 1 FROM json_each(t.flags) WHERE value='pm_triage')
		FROM tasks t WHERE (t.origin_msg<>'' OR t.kind='parent')
		AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.project_id=t.project_id AND d.report_key<>'' AND d.report_key='task:'||t.id)
		ORDER BY t.updated`)
	if err != nil {
		return nil, err
	}
	var out []Report
	var cleared []string
	for rows.Next() {
		var r Report
		var state, kind, parent, reported, decision, parentOrigin, parentKind, stuck string
		var inTriage bool // read in this query: the store has one connection, a query inside this loop would hang
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &r.Conversation, &r.MessageID, &state, &kind, &parent, &reported, &decision, &parentOrigin, &parentKind, &stuck, &inTriage); err != nil {
			rows.Close()
			return nil, err
		}
		switch {
		case kind == "parent" && stuck != "":
			r.Key = "children:" + stuck
			if r.Conversation == "" {
				r.Conversation = "pm:" + r.ProjectID // a container PM made without the person's message
			}
		case kind == "parent" && strings.HasPrefix(reported, "children:"):
			// Its sub-tasks are back on track: a later stop is news again.
			cleared = append(cleared, r.TaskID)
			continue
		case r.MessageID == "":
			continue
		case kind == "investigate" && state != "parked" && state != "canceled":
			// Its card is the report; what it leads to is reported on its own tasks.
			continue
		case decision != "":
			r.Key = "decision:" + decision
		case state == "done" && (parent == "" || parentOrigin == ""):
			r.Key = "done"
		case (state == "parked" || state == "canceled") && kind != "parent":
			if state == "parked" && inTriage {
				continue // PM triages it first (pendingTriageReports)
			}
			if parentKind == "parent" {
				continue // told together with its siblings, on the container
			}
			r.Key = state
		default:
			continue
		}
		if r.Key != reported {
			out = append(out, r)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, id := range cleared {
		if err := s.MarkReported(id, ""); err != nil {
			return nil, err
		}
	}
	protos, err := s.pendingPrototypeReports()
	if err != nil {
		return nil, err
	}
	triage, err := s.pendingTriageReports()
	if err != nil {
		return nil, err
	}
	merges, err := s.pendingMergeReviews()
	if err != nil {
		return nil, err
	}
	stalls, err := s.pendingStallReports()
	if err != nil {
		return nil, err
	}
	gaps, err := s.pendingGapReports()
	if err != nil {
		return nil, err
	}
	cadora, err := s.pendingCadoraIssueReports()
	if err != nil {
		return nil, err
	}
	return append(append(append(append(append(append(out, protos...), triage...), merges...), stalls...), gaps...), cadora...), nil
}

// pendingPrototypeReports: a design task's new prototype waiting for the person (key prototype:<id>), so
// PM looks at it first and tells them what it thinks. A design task is made by the flow in front of the
// dev tasks, so it reports to the conversation the waiting dev task came from.
func (s *Store) pendingPrototypeReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.prototype_id, t.reported,
		COALESCE(NULLIF(t.origin_conv,''), (SELECT d.origin_conv FROM tasks d WHERE d.origin_msg<>'' AND d.deps LIKE '%"'||t.id||'"%' ORDER BY d.id LIMIT 1), ''),
		COALESCE(NULLIF(t.origin_msg,''), (SELECT d.origin_msg FROM tasks d WHERE d.origin_msg<>'' AND d.deps LIKE '%"'||t.id||'"%' ORDER BY d.id LIMIT 1), ''),
		COALESCE((SELECT p.pm_gate FROM prototypes p WHERE p.id=t.prototype_id), '')
		FROM tasks t WHERE t.kind='design' AND t.state='awaiting_approval' AND t.prototype_id<>'' ORDER BY t.updated`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Report
	for rows.Next() {
		var r Report
		var proto, reported, gate string
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &proto, &reported, &r.Conversation, &r.MessageID, &gate); err != nil {
			return nil, err
		}
		r.Key = "prototype:" + proto
		if r.Key == reported {
			continue
		}
		if r.MessageID == "" {
			// No message of his to answer, but a prototype held for PM still needs PM's verdict.
			if gate != gatePending {
				continue
			}
			if r.Conversation == "" {
				r.Conversation = "pm:" + r.ProjectID
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// MarkReported stores that the outcome key was reported (or deliberately not), so it is not reported again.
func (s *Store) MarkReported(taskID, key string) error {
	return s.write(nil, func(tx *sql.Tx) error {
		if strings.HasPrefix(key, "stall:") {
			return markStall(tx, taskID, key)
		}
		_, err := tx.Exec("UPDATE tasks SET reported=? WHERE id=?", key, taskID)
		return err
	})
}

// MessageText is the text of one stored message ("" when it is gone or has no text).
func (s *Store) MessageText(id string) string {
	var body string
	if err := s.db.QueryRow("SELECT body FROM messages WHERE id=?", id).Scan(&body); err != nil {
		return ""
	}
	var b map[string]any
	json.Unmarshal([]byte(body), &b)
	text, _ := b["text"].(string)
	return strings.TrimSpace(text)
}
