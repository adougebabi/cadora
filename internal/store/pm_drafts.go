package store

import (
	"database/sql"
	"errors"
	"slices"

	"cadora/internal/model"
)

const pendingPMDraft = `conversation_id IN (?,?) AND author='pm' AND kind='text'
 AND json_extract(body,'$.draftState')='open' AND (COALESCE(json_extract(body,'$.decisionId'),'')='' OR EXISTS (
 SELECT 1 FROM decisions WHERE id=json_extract(body,'$.decisionId')
 AND project_id=? AND kind='pm' AND state='open'))`

func (s *Store) PendingPMDrafts(project string) ([]model.Message, error) {
	rows, err := s.db.Query("SELECT "+messageColumns+" FROM messages WHERE "+pendingPMDraft+" ORDER BY seq",
		"pm:"+project, "group:"+project, project)
	if err != nil {
		return nil, err
	}
	return s.scanMessages(rows)
}

// PMDraftDispatch carries the draft snapshot used to match this batch. Indexes
// maps each new dev task to its draft entry, or -1 for an independent task.
type PMDraftDispatch struct {
	ID, Raw, Question, Detail string
	TaskIDs                   []string
	Indexes                   []int
	Confirm, Inferred         bool
}

func (s *Store) linkPMDraftTasks(tx *sql.Tx, project string, draft *PMDraftDispatch, batch []*preparedTask) error {
	changed := fail(409, "STATE", "草案 %s 已更新，请刷新后再派工", draft.ID)
	var raw, prevIDs, decisionID, state, choice, options string
	err := tx.QueryRow(`SELECT json_extract(m.body,'$.draft'), COALESCE(json_extract(m.body,'$.draftTaskIds'),'[]'),
 COALESCE(d.id,''),COALESCE(d.state,''),COALESCE(d.choice,''),COALESCE(d.options,'[]')
 FROM messages m LEFT JOIN decisions d ON d.id=json_extract(m.body,'$.decisionId') AND d.project_id=? AND d.kind='pm'
 WHERE m.id=? AND m.conversation_id IN (?,?) AND m.author='pm' AND m.kind='text'
 AND json_extract(m.body,'$.draftState')='open'
 AND (d.id IS NOT NULL OR COALESCE(json_extract(m.body,'$.decisionId'),'')='')`,
		project, draft.ID, "pm:"+project, "group:"+project).Scan(&raw, &prevIDs, &decisionID, &state, &choice, &options)
	if errors.Is(err, sql.ErrNoRows) {
		return changed
	}
	if err != nil {
		return err
	}
	ids := slices.Clone(draft.TaskIDs)
	var current []string
	decodeJSON(prevIDs, &current)
	if raw != draft.Raw || (len(current) != 0 && !slices.Equal(ids, current)) ||
		(state != "open" && choice != "build" && !draft.Confirm) || len(draft.Indexes) != len(batch) {
		return changed
	}
	if draft.Inferred {
		var count int
		if err := tx.QueryRow("SELECT COUNT(*) FROM messages WHERE id<>? AND "+pendingPMDraft,
			draft.ID, "pm:"+project, "group:"+project, project).Scan(&count); err != nil {
			return err
		}
		if count != 0 {
			return changed
		}
	}
	for i, j := range draft.Indexes {
		if j < 0 {
			continue
		}
		if j >= len(ids) || ids[j] != "" {
			return changed
		}
		ids[j] = batch[i].id
	}

	fields := map[string]any{"draftTaskIds": ids, "draftState": "open"}
	var taskIDs, botNames []string
	for _, id := range ids {
		if id == "" {
			continue
		}
		var name string
		if err := tx.QueryRow(`SELECT COALESCE(NULLIF(b.name,''),t.bot_id)
 FROM tasks t LEFT JOIN bots b ON b.id=t.bot_id WHERE t.id=? AND t.project_id=?`, id, project).Scan(&name); err != nil {
			return err
		}
		taskIDs, botNames = append(taskIDs, id), append(botNames, name)
	}
	fields["taskIds"], fields["botNames"] = taskIDs, botNames
	complete := len(taskIDs) == len(ids)
	if complete {
		fields["draftState"], fields["resolved"] = "created", true
	}
	if decisionID == "" {
		if !complete {
			fields["detail"] = draft.Detail
		}
		_, err := tx.Exec("UPDATE messages SET body=json_patch(body,?) WHERE id=?", encodeJSON(fields), draft.ID)
		return err
	}
	if complete {
		if state == "open" {
			choice = "fulfilled"
			if draft.Confirm {
				choice = "build"
				fields["chosen"], fields["chosenLabel"], fields["chosenAt"] = choice, "没问题，开工吧", s.now()
			}
			if _, err := tx.Exec("UPDATE decisions SET state='answered',choice=? WHERE id=?", choice, decisionID); err != nil {
				return err
			}
		}
		return updatePMCards(tx, project, decisionID, fields)
	}

	fields["question"] = draft.Question
	if draft.Confirm && state == "answered" && choice == "build" {
		if err := reopenPMDraftBuild(tx, decisionID, options, fields); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("UPDATE decisions SET question=? WHERE id=?", draft.Question, decisionID); err != nil {
		return err
	}
	if err := patchPMCards(tx, project, decisionID, fields); err != nil {
		return err
	}
	_, err = tx.Exec("UPDATE messages SET body=json_set(body,'$.detail',?) WHERE id=?", draft.Detail, draft.ID)
	return err
}

// ReopenPMDraftBuild restores an unanswered draft after a click produced no dispatch.
func (s *Store) ReopenPMDraftBuild(project, id string, chosenAt int64) error {
	return s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		var options string
		err := tx.QueryRow(`SELECT d.options FROM decisions d JOIN messages m ON d.id=json_extract(m.body,'$.decisionId')
 WHERE d.id=? AND d.project_id=? AND d.kind='pm' AND d.state='answered' AND d.choice='build'
 AND m.conversation_id IN (?,?) AND m.author='pm' AND m.kind='text'
 AND json_extract(m.body,'$.draftState')='open' AND json_extract(m.body,'$.chosenAt')=?`,
			id, project, "pm:"+project, "group:"+project, chosenAt).Scan(&options)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		fields := map[string]any{}
		if err := reopenPMDraftBuild(tx, id, options, fields); err != nil {
			return err
		}
		return patchPMCards(tx, project, id, fields)
	})
}

func reopenPMDraftBuild(tx *sql.Tx, id, options string, fields map[string]any) error {
	if _, err := tx.Exec("UPDATE decisions SET state='open',choice='' WHERE id=?", id); err != nil {
		return err
	}
	fields["chosen"], fields["chosenLabel"], fields["chosenAt"] = nil, nil, nil
	var opts []model.Option
	decodeJSON(options, &opts)
	fields["options"] = opts
	return nil
}
