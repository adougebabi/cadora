package store

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"time"

	"cadora/internal/model"
)

// PM triages a stuck verification before the person hears of it (2026-12-21: verification kept failing on
// criteria that could never pass — exact pixel sizes, copy nobody asked for — and at the rework cap the
// person could only skip it). Two moments hand the task to PM instead of back to the dev bot or to him:
//   - the same criterion fails two verifications in a row: another dev round with the same report rarely
//     helps, the criterion or the approach is wrong;
//   - the rework cap is reached.
//
// The task is parked with the flag pm_triage and reported to PM (key "triage:<rework count>"). In that turn
// PM may fix the criteria (update_task_criteria: the task is verified again), or retry it with concrete
// instructions (task_action retry). When PM does neither, or gives no answer within TriageStale, the
// person gets the usual decision card. A task is triaged at most once per rework count.

// TriageStale is how long a task may wait for PM's triage before the person is asked.
const TriageStale = 30 * time.Minute

const flagTriage = "pm_triage"

func triagedFlag(count int) string { return fmt.Sprintf("triaged:%d", count) }

func hasFlag(t *model.Task, f string) bool { return slices.Contains(t.Flags, f) }

func addFlags(tx *sql.Tx, taskID string, flags ...string) error {
	for _, f := range flags {
		if _, err := tx.Exec(`UPDATE tasks SET flags=json_insert(flags,'$[#]',?) WHERE id=?
			AND NOT EXISTS(SELECT 1 FROM json_each(tasks.flags) WHERE value=?)`, f, taskID, f); err != nil {
			return err
		}
	}
	return nil
}

func removeFlag(tx *sql.Tx, taskID, f string) error {
	_, err := tx.Exec(`UPDATE tasks SET flags=COALESCE((SELECT json_group_array(value) FROM json_each(tasks.flags) WHERE value<>?),'[]') WHERE id=?`, f, taskID)
	return err
}

// repeatedFails are the criteria that failed in the previous verification and fail again now.
func repeatedFails(before, now []model.Criterion) []string {
	prev := map[string]bool{}
	for _, c := range before {
		if c.Status == "fail" {
			prev[c.ID] = true
		}
	}
	var out []string
	for _, c := range now {
		if c.Status == "fail" && prev[c.ID] {
			out = append(out, c.ID)
		}
	}
	return out
}

// triaged: PM already triaged the task at its current rework count.
func (f *flowTx) triaged() bool { return hasFlag(f.t, triagedFlag(f.t.ReworkCount)) }

// triage parks the task for PM's triage (see the top of the file). repeated names the criteria that failed
// twice in a row ("" at the rework cap).
func (f *flowTx) triage(report string, repeated []string) error {
	count := f.t.ReworkCount + 1
	why := fmt.Sprintf("打回 %d 次还没过", count)
	if len(repeated) > 0 {
		why = strings.Join(repeated, "、") + " 连续两轮没过"
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', rework_count=?, last_report=?, parked_reason=?, updated=? WHERE id=?",
		count, report, why+"，PM 在判断是标准的问题还是做法的问题", f.now, f.t.ID); err != nil {
		return err
	}
	if err := addFlags(f.tx, f.t.ID, flagTriage, triagedFlag(count)); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: fmt.Sprintf("%s %s，我先看看是验收标准写得有问题，还是做法不对，再决定怎么改", f.t.ID, why), Detail: report})
}

// InTriage reports whether the task waits for PM's triage.
func (s *Store) InTriage(taskID string) bool {
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM tasks, json_each(tasks.flags) f WHERE tasks.id=? AND f.value=?", taskID, flagTriage).Scan(&n)
	return n > 0
}

// pendingTriageReports: tasks parked for PM's triage, reported once per rework count.
func (s *Store) pendingTriageReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.rework_count, t.reported, t.origin_conv, t.origin_msg FROM tasks t
		WHERE t.state='parked' AND EXISTS(SELECT 1 FROM json_each(t.flags) f WHERE f.value=?) ORDER BY t.updated`, flagTriage)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Report
	for rows.Next() {
		var r Report
		var count int
		var reported string
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &count, &reported, &r.Conversation, &r.MessageID); err != nil {
			return nil, err
		}
		r.Key = fmt.Sprintf("triage:%d", count)
		if r.Key == reported {
			continue
		}
		if r.Conversation == "" {
			r.Conversation = "pm:" + r.ProjectID
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// FinishTriage ends PM's triage of a task: when PM fixed the criteria or retried it, nothing more; when the
// task is still parked, the person gets the decision card PM could not spare him.
func (s *Store) FinishTriage(taskID string) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if !hasFlag(t, flagTriage) {
			return nil
		}
		if err := removeFlag(tx, taskID, flagTriage); err != nil {
			return err
		}
		if t.State != "parked" {
			return nil // PM fixed the criteria or sent it back with instructions
		}
		p, err := projectTx(tx, t.ProjectID)
		if err != nil {
			return err
		}
		f := &flowTx{s: s, tx: tx, now: s.now(), t: t, p: p}
		if _, err := tx.Exec("UPDATE tasks SET parked_reason=? WHERE id=?", fmt.Sprintf("打回 %d 次，PM 也没找到改法，等你决定", t.ReworkCount), taskID); err != nil {
			return err
		}
		return f.reworkCapCard(t.ReworkCount, t.LastReport)
	})
}

// FinishStaleTriages hands tasks PM has not triaged within TriageStale to the person.
func (s *Store) FinishStaleTriages() error {
	// Also clears the flag of a task PM moved on from in another turn (retried, canceled).
	rows, err := s.db.Query(`SELECT t.id FROM tasks t WHERE (t.state<>'parked' OR t.updated<?)
		AND EXISTS(SELECT 1 FROM json_each(t.flags) f WHERE f.value=?)`, s.now()-TriageStale.Milliseconds(), flagTriage)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.FinishTriage(id); err != nil {
			return err
		}
	}
	return rows.Err()
}
