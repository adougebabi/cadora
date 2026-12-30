package store

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"cadora/internal/model"
)

// PM signs merges (his decision of 2026-12-21): a dev task whose verification passed with every criterion
// proved used to wait for his merge click; tasks the verify bot judged from screenshots never built up the
// "trusted" record, so every UI task waited on him. Now, unless the project says MergeApprover "me":
//   - the task waits in awaiting_merge with the flag pm_merge (not in his inbox, not counted as waiting on
//     him, no "等你合并" card); the card it would have got is kept on the task's own timeline;
//   - PM looks at the evidence and signs (merge: it lands; he hears afterwards and can ask PM to roll it
//     back) or sends it back with notes;
//   - PM gives no verdict, or none within MergeReviewStale: the card goes to him as before.

// MergeReviewStale is how long a verified task may wait for PM's sign-off before he is asked.
const MergeReviewStale = 30 * time.Minute

const flagMergeReview = "pm_merge"

// flagPMSigned marks a task PM signed for merging: the merge notice tells him so and how to roll it back.
const flagPMSigned = "pm_signed"

// pmSignsMerges: the project lets PM sign verified merges (the default).
func pmSignsMerges(st model.ProjectSettings) bool { return st.MergeApprover != "me" }

// heldForPM is the SQL condition for a task whose merge waits for PM's sign-off.
const heldForPM = "EXISTS(SELECT 1 FROM json_each(tasks.flags) WHERE value='" + flagMergeReview + "')"

// holdMergeForPM parks a verified task for PM's sign-off, keeping the merge card on the task's timeline.
func holdMergeForPM(tx *sql.Tx, now int64, taskID string, card map[string]any) error {
	if err := addFlags(tx, taskID, flagMergeReview); err != nil {
		return err
	}
	_, err := insertMessage(tx, now, "task:"+taskID, "pm", "result", card)
	return err
}

// InMergeReview reports whether the task's merge waits for PM.
func (s *Store) InMergeReview(taskID string) bool {
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM tasks WHERE id=? AND "+heldForPM, taskID).Scan(&n)
	return n > 0
}

// pendingMergeReviews: tasks waiting for PM's sign-off, reported once per verification.
func (s *Store) pendingMergeReviews() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.rework_count, t.reported, t.origin_conv, t.origin_msg FROM tasks t
		WHERE t.state='awaiting_merge' AND EXISTS(SELECT 1 FROM json_each(t.flags) WHERE value=?) ORDER BY t.updated`, flagMergeReview)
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
		r.Key = fmt.Sprintf("merge_review:%d", count)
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

// SignMerge is PM's sign-off: the verified task goes to the merge queue, and his merge notice says PM signed.
func (s *Store) SignMerge(taskID, summary string) error {
	if !s.InMergeReview(taskID) {
		return fail(409, "STATE", "%s 不在等 PM 签字合并", taskID)
	}
	if strings.TrimSpace(summary) == "" {
		return fail(400, "INVALID", "一句话写清看了哪些证据、为什么可以合并")
	}
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		if err := removeFlag(tx, taskID, flagMergeReview); err != nil {
			return err
		}
		return addFlags(tx, taskID, flagPMSigned)
	})
	if err != nil {
		return err
	}
	_, err = s.TaskActionWithReason(taskID, "merge", RejectByPM, "PM 看过验收证据签字合并："+strings.TrimSpace(summary))
	return err
}

// DeclineMerge is PM sending a verified task back instead of merging it (its notes go to the dev bot).
func (s *Store) DeclineMerge(taskID string, notes []RejectNote) error {
	if !s.InMergeReview(taskID) {
		return fail(409, "STATE", "%s 不在等 PM 签字合并", taskID)
	}
	if err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error { return removeFlag(tx, taskID, flagMergeReview) }); err != nil {
		return err
	}
	_, err := s.RejectTaskByPM(taskID, notes)
	return err
}

// FinishMergeReview ends PM's review: a task still held goes to him with the merge card it would have got.
func (s *Store) FinishMergeReview(taskID string) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		var projectID, state string
		var held int
		err := tx.QueryRow("SELECT project_id, state, "+heldForPM+" FROM tasks WHERE id=?", taskID).Scan(&projectID, &state, &held)
		if err != nil || held == 0 {
			return nil
		}
		if err := removeFlag(tx, taskID, flagMergeReview); err != nil {
			return err
		}
		if state != "awaiting_merge" {
			return nil
		}
		var raw string
		tx.QueryRow(`SELECT body FROM messages WHERE conversation_id=? AND kind='result' AND json_extract(body,'$.taskId')=?
			ORDER BY seq DESC LIMIT 1`, "task:"+taskID, taskID).Scan(&raw)
		card := map[string]any{}
		decodeJSON(raw, &card)
		if len(card) == 0 {
			card = map[string]any{"taskId": taskID, "phase": "result", "outcome": "pass", "headline": taskID + " 已验收通过，等你合并",
				"actions": []map[string]any{{"id": "back", "label": "打回"}, {"id": "merge", "label": "合并", "primary": true}}}
		}
		if _, err := tx.Exec("UPDATE tasks SET updated=? WHERE id=?", s.now(), taskID); err != nil {
			return err
		}
		_, err = insertMessage(tx, s.now(), "pm:"+projectID, "pm", "result", card)
		return err
	})
}

// FinishStaleMergeReviews hands tasks PM has not signed within MergeReviewStale to him.
func (s *Store) FinishStaleMergeReviews() error {
	rows, err := s.db.Query("SELECT id FROM tasks WHERE "+heldForPM+" AND (state<>'awaiting_merge' OR updated<?)", s.now()-MergeReviewStale.Milliseconds())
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
		if err := s.FinishMergeReview(id); err != nil {
			return err
		}
	}
	return rows.Err()
}

// Evidence is one piece of a task's latest verification evidence (a screenshot).
type Evidence struct {
	Label, ArtifactID string
}

// TaskEvidence lists the screenshots of the task's latest verification.
func (s *Store) TaskEvidence(taskID string) []Evidence {
	a := loadAcceptance(s.db, taskID)
	if a == nil || a.MessageID == "" {
		return nil
	}
	var raw string
	s.db.QueryRow("SELECT body FROM messages WHERE id=?", a.MessageID).Scan(&raw)
	var body struct {
		Evidence []map[string]string `json:"evidence"`
	}
	decodeJSON(raw, &body)
	var out []Evidence
	for _, e := range body.Evidence {
		if e["kind"] == "screenshot" && e["artifactId"] != "" {
			out = append(out, Evidence{Label: e["label"], ArtifactID: e["artifactId"]})
		}
	}
	return out
}

// TextEvidence is a text file the AI verify bot left as proof: a request and its answer, command output.
type TextEvidence struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

// maxEvidenceText bounds what PM reads of one evidence file, maxEvidenceFiles how many.
const (
	maxEvidenceText  = 2000
	maxEvidenceFiles = 12
)

// TaskEvidenceText lists the text evidence of the task's latest finished verification. Backend work has no
// screenshots; without this PM signed it on the verdicts alone.
func (s *Store) TaskEvidenceText(taskID string) []TextEvidence {
	rows, err := s.db.Query(`SELECT id, name FROM artifacts WHERE kind='file' AND name LIKE 'verdict-%' AND run_id=(
		SELECT id FROM runs WHERE task_id=? AND kind='verify' AND state='succeeded' ORDER BY ended DESC, id DESC LIMIT 1)
		ORDER BY name LIMIT ?`, taskID, maxEvidenceFiles)
	if err != nil {
		return nil
	}
	var ids, names []string
	for rows.Next() {
		var id, name string
		if rows.Scan(&id, &name) == nil {
			ids, names = append(ids, id), append(names, name)
		}
	}
	rows.Close()
	var out []TextEvidence
	for i, id := range ids {
		if _, data, err := s.ArtifactData(id); err == nil {
			out = append(out, TextEvidence{Name: strings.TrimPrefix(names[i], "verdict-"), Text: truncate(strings.ToValidUTF8(string(data), "�"), maxEvidenceText)})
		}
	}
	return out
}

// RevertMerged creates the task that rolls a merged task back (git revert of its merge commit), for the
// dev bot that made it, at the front of the queue.
func (s *Store) RevertMerged(taskID, reason string) (*model.Task, error) {
	t, err := s.Task(taskID)
	if err != nil {
		return nil, err
	}
	if t.State != "done" {
		return nil, fail(409, "STATE", "%s 还没合并（%s），不用回滚", taskID, t.State)
	}
	sha := ""
	if a := loadAcceptance(s.db, taskID); a != nil {
		sha = a.MergeSHA
	}
	if sha == "" {
		return nil, fail(409, "STATE", "找不到 %s 合并进去的提交，没法自动回滚", taskID)
	}
	brief := fmt.Sprintf("把 %s「%s」合并进目标分支的提交 %s 撤回：用 git revert %s 生成一个反向提交（有冲突就按「回到这次改动之前」解决），不要改别的。\n回滚原因：%s",
		taskID, t.Title, shortSHA(sha), sha, firstNonEmpty(strings.TrimSpace(reason), "他要求回滚"))
	return s.CreateTask(t.ProjectID, NewTask{Title: "回滚：" + truncate(t.Title, 20), Brief: brief, Bot: t.BotID, Priority: "high", Size: "small",
		Criteria: []model.Criterion{{Text: fmt.Sprintf("当查看目标分支时，应有一个撤回 %s 的提交，%s 改动的文件回到合并之前的内容", shortSHA(sha), taskID)}}})
}
