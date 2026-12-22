package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"cadora/internal/model"
)

// PMDraftEntry records the task for one position in the stored draft, including
// entries skipped by the existing similar-task check.
type PMDraftEntry struct {
	Created  *PMCreatedTask  `json:",omitempty"`
	Existing *PMExistingTask `json:",omitempty"`
}

type PMCreatedTask struct {
	ID, Title, Bot, Priority string
	Labels                   []string `json:",omitempty"`
	Criteria                 int
	Queue                    int    `json:",omitempty"`
	Parent                   string `json:",omitempty"`
	Design                   string `json:",omitempty"`
}

type PMExistingTask struct{ ID, Title, State string }

// CreatePMDraftTasks commits tasks, their draft entries, and both draft cards
// together. entries holds one slot per draft item, with existing matches filled
// in and empty slots corresponding to inputs in order.
func (s *Store) CreatePMDraftTasks(projectID, title, draftID, conversation, source string, inputs []NewTask, entries []PMDraftEntry) ([]PMDraftEntry, bool, error) {
	pending := 0
	for _, entry := range entries {
		if entry.Existing == nil {
			pending++
		}
	}
	if len(entries) == 0 || pending != len(inputs) {
		return nil, false, fmt.Errorf("draft entries do not match task inputs")
	}
	var batch []*preparedTask
	var parent string
	if len(inputs) > 0 {
		var err error
		batch, parent, err = s.prepareTasks(projectID, inputs)
		if err != nil {
			return nil, false, err
		}
	}
	var replay bool
	err := s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		// Acquire SQLite's writer lock before reading, including when two stores
		// share the database. A deferred read transaction could see a stale draft.
		if _, err := tx.Exec("UPDATE messages SET body=body WHERE 0"); err != nil {
			return err
		}
		var state, decision, saved string
		var partiallyLinked bool
		err := tx.QueryRow(`SELECT json_extract(body,'$.draftState'), COALESCE(json_extract(body,'$.decisionId'),''),
			COALESCE(json_extract(body,'$.draftResult'),''), json_type(body,'$.draftTaskIds') IS NOT NULL FROM messages
			WHERE id=? AND conversation_id IN (?,?) AND author='pm' AND kind='text'
			AND json_extract(body,'$.draftState') IN ('open','created')`,
			draftID, "pm:"+projectID, "group:"+projectID).Scan(&state, &decision, &saved, &partiallyLinked)
		if errors.Is(err, sql.ErrNoRows) {
			return notFound("draft", draftID)
		}
		if err != nil {
			return err
		}
		if saved != "" {
			replay = true
			return json.Unmarshal([]byte(saved), &entries)
		}
		if state != "open" || partiallyLinked {
			return fail(409, "STATE", "草案 %s 已更新，请刷新后重试", draftID)
		}
		if len(batch) > 0 {
			if err := s.insertTasks(tx, projectID, title, parent, batch, true); err != nil {
				return err
			}
		}
		ids, names, origins, existing := []string{}, []string{}, []string{}, []string{}
		i := 0
		for j := range entries {
			if entries[j].Existing != nil {
				existing = append(existing, entries[j].Existing.ID)
				continue
			}
			item, err := s.pmDraftTask(tx, batch[i])
			if err != nil {
				return err
			}
			i++
			entries[j].Created = item
			ids, names = append(ids, item.ID), append(names, item.Bot)
			origins = append(origins, item.ID)
			if item.Parent != "" && !slices.Contains(origins, item.Parent) {
				origins = append(origins, item.Parent)
			}
		}
		if err := setTaskOrigin(tx, projectID, origins, conversation, source); err != nil {
			return err
		}
		if decision != "" {
			if err := finishPMDraft(tx, s.now(), projectID, decision, ids, names, existing); err != nil {
				return err
			}
		}
		_, err = tx.Exec(`UPDATE messages SET body=json_patch(body, ?) WHERE id=?`, encodeJSON(map[string]any{
			"draftState": "created", "draftResult": entries, "taskIds": ids, "botNames": names, "existingTaskIds": existing,
		}), draftID)
		return err
	})
	if err != nil {
		return nil, false, err
	}
	if !replay && len(batch) > 0 {
		s.signalQueueChange()
	}
	return entries, replay, nil
}

func (s *Store) pmDraftTask(tx *sql.Tx, input *preparedTask) (*PMCreatedTask, error) {
	task, err := taskTx(tx, input.id)
	if err != nil {
		return nil, err
	}
	item := &PMCreatedTask{ID: task.ID, Title: task.Title, Priority: task.Priority, Labels: task.Labels, Criteria: len(task.Criteria), Queue: task.QueuePos, Parent: task.ParentID, Design: input.DesignTask}
	if input.Design {
		related, err := s.designRelated(tx, task)
		if err != nil {
			return nil, err
		}
		if design := designGate(task, related); design != nil {
			item.Design = design.DesignTask
		}
	}
	err = tx.QueryRow("SELECT name FROM bots WHERE id=?", task.BotID).Scan(&item.Bot)
	return item, err
}

// PMDraftEntries reads the recorded result. Completed cards written before
// per-entry results were saved still carry the IDs of their original tasks.
func PMDraftEntries(m *model.Message) ([]PMDraftEntry, error) {
	if raw, present := m.Body["draftResult"]; present {
		var entries []PMDraftEntry
		err := json.Unmarshal([]byte(encodeJSON(raw)), &entries)
		return entries, err
	}
	var entries []PMDraftEntry
	if m.Body["draftState"] == "created" {
		ids, _ := m.Body["taskIds"].([]any)
		names, _ := m.Body["botNames"].([]any)
		for i, id := range ids {
			taskID, ok := id.(string)
			if !ok || taskID == "" {
				return nil, fmt.Errorf("invalid task ID in draft %s", m.ID)
			}
			item := &PMCreatedTask{ID: taskID}
			if i < len(names) {
				item.Bot, _ = names[i].(string)
			}
			entries = append(entries, PMDraftEntry{Created: item})
		}
	}
	return entries, nil
}

// A repeated build click can return the completed card without scheduling
// another PM turn. Other answered decisions retain their existing conflict.
func (s *Store) replayPMDraftDecision(d model.Decision, option string) (*model.Decision, *model.Message, error) {
	if d.Kind == "pm" && option == "build" {
		m, err := s.PMDraftByDecision(d.ProjectID, d.ID)
		if err != nil {
			return nil, nil, err
		}
		if m != nil && m.Body["draftState"] == "created" {
			var answer model.PMAnswer
			if err := json.Unmarshal([]byte(encodeJSON(m.Body)), &answer); err != nil {
				return nil, nil, err
			}
			d.Choice, d.State, d.Options, d.PMAnswer = "build", "answered", []model.Option{}, &answer
			return &d, nil, nil
		}
	}
	return nil, nil, fail(409, "STATE", "decision %s is already answered", d.ID)
}
