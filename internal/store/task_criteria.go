package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
)

type TaskCriteriaUpdate struct {
	Criteria      []model.Criterion
	Checks        []model.Check
	FailedCheckID string
	Reason        string
	SourceMessage string
}

// UpdateTaskCriteria patches existing entries by ID and records both versions in the same transaction.
func (s *Store) UpdateTaskCriteria(projectID, taskID string, in TaskCriteriaUpdate) error {
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.ProjectID != projectID {
			return notFound("task", taskID)
		}
		if t.State == "done" || t.Kind != "dev" {
			return fail(409, "STATE", "%s 当前不能修改验收标准（%s）", taskID, t.State)
		}
		if t.State == "integrating" {
			var active int
			if err := tx.QueryRow("SELECT count(*) FROM runs WHERE task_id=? AND kind='integrate' AND state IN ('running','suspended')", taskID).Scan(&active); err != nil {
				return err
			}
			if active > 0 {
				return fail(409, "STATE", "%s 的合并已开始，暂时不能修改验收标准", taskID)
			}
		}
		if strings.TrimSpace(in.Reason) == "" || in.FailedCheckID == "" {
			return fail(400, "INVALID", "请填写失败的检查编号和修改原因")
		}
		failedIndex := slices.IndexFunc(t.Checks, func(c model.Check) bool { return c.ID == in.FailedCheckID })
		failedCheck := model.Check{}
		if failedIndex >= 0 {
			failedCheck = t.Checks[failedIndex]
		} else if crit, ok := strings.CutPrefix(in.FailedCheckID, "ai-"); ok && slices.ContainsFunc(t.Criteria, func(c model.Criterion) bool { return c.ID == crit }) {
			// A criterion the verify bot judged (no machine check): its result is "ai-<criterion>".
			failedCheck = model.Check{ID: in.FailedCheckID, Criteria: []string{crit}}
		} else {
			return fail(400, "INVALID", "任务 %s 没有检查 %q", taskID, in.FailedCheckID)
		}

		criteria, checks := slices.Clone(t.Criteria), slices.Clone(t.Checks)
		seen := map[string]bool{}
		for _, edit := range in.Criteria {
			i := slices.IndexFunc(criteria, func(c model.Criterion) bool { return c.ID == edit.ID })
			if i < 0 || seen[edit.ID] || strings.TrimSpace(edit.Text) == "" {
				return fail(400, "INVALID", "验收标准 %q 不存在、重复或文本为空", edit.ID)
			}
			seen[edit.ID] = true
			criteria[i].Text = edit.Text
		}
		var repoPaths []string
		seen = map[string]bool{}
		for _, edit := range in.Checks {
			i := slices.IndexFunc(checks, func(c model.Check) bool { return c.ID == edit.ID })
			if i < 0 || seen[edit.ID] {
				return fail(400, "INVALID", "检查 %q 不存在或重复", edit.ID)
			}
			seen[edit.ID] = true
			run := strings.TrimSpace(edit.Run)
			if (run == "") == (edit.HTTP == nil) || (edit.HTTP != nil && strings.TrimSpace(edit.HTTP.URL) == "") {
				return fail(400, "INVALID", "检查 %q 需要填写 run 或 url，二选一", edit.ID)
			}
			paths := checkRepositoryPaths(run)
			if len(paths) > 0 && repoPaths == nil {
				repoPaths, err = criteriaRepositoryPaths(tx, t)
				if err != nil {
					return err
				}
			}
			for _, p := range paths {
				if !repositoryPathExists(repoPaths, p) {
					return fail(400, "INVALID", "检查 %s 引用的仓库路径 %q 不存在（目标分支 %s）", edit.ID, p, t.TargetBranch)
				}
			}
			if before := checks[i].HTTP; before != nil && edit.HTTP != nil {
				revised := *before
				revised.URL = edit.HTTP.URL
				if edit.HTTP.Has != nil {
					revised.Has = edit.HTTP.Has
				}
				edit.HTTP = &revised
			}
			checks[i].Run, checks[i].HTTP = run, edit.HTTP
		}
		if encodeJSON(criteria) == encodeJSON(t.Criteria) && encodeJSON(checks) == encodeJSON(t.Checks) {
			return fail(400, "INVALID", "没有验收标准或检查发生变化")
		}

		// Proof belongs to one complete verification. Never allow an older verdict to merge edited criteria.
		for i := range criteria {
			criteria[i].Status, criteria[i].Proof = "", ""
		}
		now := s.now()
		var previousRun int64
		if err := tx.QueryRow("SELECT coalesce(max(rowid),0) FROM runs WHERE task_id=?", taskID).Scan(&previousRun); err != nil {
			return err
		}
		change := model.CriteriaChange{
			FailedCheck: failedCheck, Reason: strings.TrimSpace(in.Reason), SourceMessage: in.SourceMessage,
			Before: model.CriteriaSnapshot{Criteria: t.Criteria, Checks: t.Checks},
			After:  model.CriteriaSnapshot{Criteria: criteria, Checks: checks},
		}
		change.FailedRunID, err = criteriaFailedRun(tx, taskID, in.FailedCheckID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE tasks SET criteria=?, checks=?, acceptance='', updated=? WHERE id=?",
			encodeJSON(criteria), encodeJSON(checks), now, taskID); err != nil {
			return err
		}
		triage := t.State == "parked" && hasFlag(t, flagTriage)
		if triage {
			// PM fixed the criterion it was triaging: verify the same work against the new criteria.
			if err := removeFlag(tx, taskID, flagTriage); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE tasks SET parked_reason='' WHERE id=?", taskID); err != nil {
				return err
			}
		}
		if t.State == "verifying" || t.State == "awaiting_merge" || t.State == "integrating" || triage {
			if err := cancelActive(tx, now, taskID); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE tasks SET state='verifying', updated=? WHERE id=?", now, taskID); err != nil {
				return err
			}
			f := flowTx{s: s, tx: tx, now: now, t: t}
			if _, err := f.queueVerify(); err != nil {
				return err
			}
		} else if t.State == "paused" {
			// Resuming a task paused at manual merge must verify again.
			if _, err := tx.Exec("UPDATE tasks SET paused_from='' WHERE id=? AND paused_from='awaiting_merge'", taskID); err != nil {
				return err
			}
		}
		_, err = insertMessage(tx, now, "task:"+taskID, "pm", "criteria_updated", map[string]any{"change": change, "previousRun": previousRun})
		return err
	})
}

func criteriaRepositoryPaths(tx *sql.Tx, t *model.Task) ([]string, error) {
	p, err := projectTx(tx, t.ProjectID)
	if err != nil {
		return nil, err
	}
	var rawHeads string
	if err := tx.QueryRow("SELECT target_heads FROM projects WHERE id=?", p.ID).Scan(&rawHeads); err != nil {
		return nil, err
	}
	var heads []string
	decodeJSON(rawHeads, &heads)
	for _, spaceID := range projectSpaces(tx, p.ID, p.Settings) {
		var raw string
		err := tx.QueryRow("SELECT facts FROM project_checks WHERE project_id=? AND space_id=? AND stale=0", p.ID, spaceID).Scan(&raw)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return nil, err
		}
		var facts RepoFacts
		decodeJSON(raw, &facts)
		if len(heads) > 0 && facts.TargetHead != heads[0] {
			continue
		}
		if facts.Target == t.TargetBranch && facts.Error == "" && facts.RepositoryPaths != nil {
			slices.Sort(facts.RepositoryPaths)
			return facts.RepositoryPaths, nil
		}
	}
	return nil, fail(409, "REPO_PATHS_UNAVAILABLE", "没有分支 %s 的完整文件清单，无法校验路径。请让已升级的工作空间重新检查仓库后重试", t.TargetBranch)
}

func criteriaFailedRun(tx *sql.Tx, taskID, checkID string) (string, error) {
	rows, err := tx.Query("SELECT id, result FROM runs WHERE task_id=? AND kind='verify' AND state='succeeded' AND rowid>"+criteriaRunCutoff+" ORDER BY rowid DESC", taskID)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	for rows.Next() {
		var id, raw string
		if err := rows.Scan(&id, &raw); err != nil {
			return "", err
		}
		var r RunResult
		decodeJSON(raw, &r)
		if slices.ContainsFunc(r.Checks, func(c flow.CheckResult) bool {
			return c.ID == checkID && (c.Status == "fail" || c.Status == "error" || c.Status == "baseline_fail")
		}) {
			return id, nil
		}
	}
	return "", rows.Err()
}

// Only runs queued after the newest criteria update can prove the current criteria.
const criteriaRunCutoff = `coalesce((SELECT json_extract(body,'$.previousRun') FROM messages
	WHERE conversation_id='task:'||task_id AND kind='criteria_updated' ORDER BY seq DESC LIMIT 1),0)`

func readCriteriaChanges(tx *sql.Tx, id string) ([]model.CriteriaChange, error) {
	rows, err := tx.Query("SELECT id, author, at, body FROM messages WHERE conversation_id=? AND kind='criteria_updated' ORDER BY seq DESC", "task:"+id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var changes []model.CriteriaChange
	for rows.Next() {
		var messageID, by, raw string
		var at int64
		if err := rows.Scan(&messageID, &by, &at, &raw); err != nil {
			return nil, err
		}
		var data struct{ Change model.CriteriaChange }
		if err := json.Unmarshal([]byte(raw), &data); err != nil {
			return nil, fmt.Errorf("criteria change %s: %w", messageID, err)
		}
		data.Change.ID, data.Change.By, data.Change.At = messageID, by, at
		changes = append(changes, data.Change)
	}
	return changes, rows.Err()
}
