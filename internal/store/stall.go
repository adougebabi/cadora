package store

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// ---------- stuck tasks (8c) ----------
//
// Nobody noticed when a plan bot asked questions he had no way to answer, or when a step failed a dozen
// times: every single stop looked normal on its own. The patrol looks at the task instead of the event: a
// task that keeps failing, sits parked with nobody on it, waits for him much longer than usual, or sits in
// a working state with nothing queued or running goes to PM (report key stall:…), which finds out why and
// fixes it, or tells him in a sentence. Each finding is reported once (flag stall_reported:<key>).

const (
	// StallFails failed runs since the task's last finished one make it stuck (and again at each multiple).
	StallFails = 4
	// StallParked: parked this long with no card for him, no PM triage and nothing queued.
	StallParked = 2 * time.Hour
	// StallOrphan: in a working state this long with nothing queued or running.
	StallOrphan = 6 * time.Hour
	// StallWaiting: waiting for him (a card, an approval) this long.
	StallWaiting = 24 * time.Hour
)

const flagStall = "stall_reported:"

// workingStates are the states in which something should be queued or running.
var workingStates = map[string]bool{"ready": true, "developing": true, "designing": true, "verifying": true, "integrating": true}

// Stall is what the patrol found about a stuck task, for PM's note.
type Stall struct {
	Kind  string // fails, parked, orphan, waiting
	Fails int    // failed runs since the last finished one
	Hours int    // hours since the task last changed
}

// ParseStallKey reads a report key stall:<kind>:<n>:<fails>:<hours>.
func ParseStallKey(key string) (Stall, bool) {
	var st Stall
	var n int
	rest, ok := strings.CutPrefix(key, "stall:")
	if !ok {
		return st, false
	}
	parts := strings.Split(rest, ":")
	if len(parts) != 4 {
		return st, false
	}
	st.Kind = parts[0]
	_, err := fmt.Sscanf(parts[1]+" "+parts[2]+" "+parts[3], "%d %d %d", &n, &st.Fails, &st.Hours)
	return st, err == nil
}

// pendingStallReports lists stuck tasks for PM (only when PM watches the projects).
func (s *Store) pendingStallReports() ([]Report, error) {
	if !s.PMTriagesStops {
		return nil, nil
	}
	// Everything is read in this one query: the store has one connection (no queries inside the loop).
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.state, t.updated,
		COALESCE((SELECT substr(f.value, length(?)+1) FROM json_each(t.flags) f WHERE f.value LIKE ?||'%'), ''),
		(SELECT COUNT(*) FROM runs r WHERE r.task_id=t.id AND r.state='failed' AND r.kind IN ('dev','design','plan','investigate','knowledge')
			AND r.rowid > COALESCE((SELECT MAX(x.rowid) FROM runs x WHERE x.task_id=t.id AND x.state='succeeded'), 0)),
		EXISTS(SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('queued','running')),
		EXISTS(SELECT 1 FROM decisions d WHERE d.task_id=t.id AND d.state='open'),
		EXISTS(SELECT 1 FROM json_each(t.flags) f WHERE f.value IN (?,?))
		FROM tasks t WHERE t.state NOT IN ('done','canceled','paused') AND t.kind<>'parent' ORDER BY t.updated`,
		flagStall, flagStall, flagTriage, flagMergeReview)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := s.now()
	var out []Report
	for rows.Next() {
		var r Report
		var state, reported string
		var updated int64
		var fails int
		var active, asked, withPM bool
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &state, &updated, &reported, &fails, &active, &asked, &withPM); err != nil {
			return nil, err
		}
		if withPM {
			continue // PM has it already (triage, merge sign-off)
		}
		age := time.Duration(now-updated) * time.Millisecond
		hours := int(age.Hours())
		switch {
		case fails >= StallFails:
			r.Key = fmt.Sprintf("stall:fails:%d:%d:%d", fails/StallFails, fails, hours)
		case state == "parked" && !asked && !active && age >= StallParked:
			r.Key = fmt.Sprintf("stall:parked:%d:%d:%d", updated, fails, hours)
		case (asked || state == "awaiting_approval" || state == "awaiting_merge") && age >= StallWaiting:
			r.Key = fmt.Sprintf("stall:waiting:%d:%d:%d", updated, fails, hours)
		case workingStates[state] && !active && age >= StallOrphan:
			r.Key = fmt.Sprintf("stall:orphan:%d:%d:%d", updated, fails, hours)
		default:
			continue
		}
		if stallID(r.Key) == reported {
			continue
		}
		r.Conversation = "pm:" + r.ProjectID
		out = append(out, r)
	}
	return out, rows.Err()
}

// stallID is the part of a stall key that names the finding (kind and its counter), without the hours
// that change on every look.
func stallID(key string) string {
	parts := strings.SplitN(strings.TrimPrefix(key, "stall:"), ":", 3)
	if len(parts) < 2 {
		return key
	}
	return parts[0] + ":" + parts[1]
}

// markStall remembers the stall finding reported for the task (in a flag: the reported column belongs to
// the outcome reports, and sharing it would make them report again).
func markStall(tx *sql.Tx, taskID, key string) error {
	var old string
	tx.QueryRow(`SELECT COALESCE((SELECT f.value FROM tasks, json_each(tasks.flags) f WHERE tasks.id=? AND f.value LIKE ?||'%'), '')`,
		taskID, flagStall).Scan(&old)
	if old != "" {
		if err := removeFlag(tx, taskID, old); err != nil {
			return err
		}
	}
	return addFlags(tx, taskID, flagStall+stallID(key))
}
