package store

import (
	"database/sql"
	"errors"

	"cadora/internal/model"
)

// The caller holds the store write transaction. Keep the chat explanation,
// inbox entry and PM card together, including when two patrols overlap.
func reportProblem(tx *sql.Tx, now int64, project, key string, line chatLine, kind, question string, options []model.Option) error {
	var id string
	err := tx.QueryRow("SELECT id FROM decisions WHERE project_id=? AND report_key=?", project, key).Scan(&id)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err := postPMAlert(tx, now, project, line); err != nil {
		return err
	}
	d := model.Decision{ProjectID: project, TaskID: line.TaskID, Kind: kind, Question: question, Options: options, CreatedAt: now}
	return insertDecision(tx, &d, key)
}

func insertDecision(tx *sql.Tx, d *model.Decision, key string) error {
	return insertDecisionCard(tx, d, key, "", nil)
}

func insertDecisionCard(tx *sql.Tx, d *model.Decision, key, situation string, draft *model.Message) error {
	id, err := nextFreeID(tx, "decision", "D-", "decisions")
	if err != nil {
		return err
	}
	d.ID, d.State = id, "open"
	if key == "task:"+d.TaskID {
		if err := addSkipOption(tx, d); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("INSERT INTO decisions(id,project_id,task_id,question,options,state,created,kind,report_key,auto_at) VALUES(?,?,?,?,?,'open',?,?,?,?)", id, d.ProjectID, d.TaskID, d.Question, encodeJSON(d.Options), d.CreatedAt, d.Kind, key, d.AutoAt); err != nil {
		return err
	}
	body := map[string]any{"decisionId": id, "taskId": d.TaskID, "question": d.Question, "options": d.Options}
	if d.AutoAt > 0 {
		body["autoAt"] = d.AutoAt
	}
	if d.Kind == "pm" {
		body["situation"] = situation
	}
	// The legacy confirmation message and the draft share one inbox action.
	if draft != nil {
		for _, k := range []string{"decisionId", "question", "options"} {
			draft.Body[k] = body[k]
		}
		conv := draft.ConversationID
		if conv == "" {
			conv = "pm:" + d.ProjectID
		}
		*draft, err = insertMessage(tx, d.CreatedAt, conv, "pm", "text", draft.Body)
		if err != nil {
			return err
		}
		body["draftId"] = draft.ID
	}
	_, err = insertMessage(tx, d.CreatedAt, "pm:"+d.ProjectID, "pm", "decision", body)
	return err
}

// Resolve only this report. A person's choice is part of the history, even
// after the underlying problem clears without further intervention.
func resolveProblem(tx *sql.Tx, project, key string) (bool, error) {
	var id string
	err := tx.QueryRow(`UPDATE decisions SET report_key='',state='answered',
		choice=CASE WHEN state='open' THEN 'resolved' ELSE choice END
		WHERE project_id=? AND report_key=? AND report_key<>'' RETURNING id`, project, key).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	_, err = tx.Exec(`UPDATE messages SET body=json_set(body,'$.resolved',json('true'))
		WHERE conversation_id=? AND kind='decision' AND json_extract(body,'$.decisionId')=?`, "pm:"+project, id)
	return true, err
}

func (f *flowTx) escalate(kind, text, detail, question string, options []model.Option) error {
	return reportProblem(f.tx, f.now, f.t.ProjectID, "task:"+f.t.ID, chatLine{Text: text, Detail: detail, TaskID: f.t.ID}, kind, question, options)
}

// Retry, pause and cancel already acknowledge the action in the group.
// For a dispatch, include the recovery sentence there as well.
func (f *flowTx) resolveTaskReport(action string) error {
	id, project := f.t.ID, f.t.ProjectID
	var text string
	switch action {
	case "retry":
		text = "我已经把 " + id + " 放回队列，轮到时会从上次停下的地方继续。"
	case "back":
		text = "我已经把 " + id + " 交回开发，等修改完成再验收。"
	case "continue":
		text = "我已经把 " + id + " 放回队列，接下来会带着上次的失败报告继续修。"
	case "pause":
		text = "我已暂停 " + id + "，等你恢复后再继续。"
	case "cancel":
		text = "我已取消 " + id + "，这次不用再处理了。"
	default:
		return nil
	}
	resolved, err := resolveProblem(f.tx, project, "task:"+id)
	if err != nil || !resolved {
		return err
	}
	if action == "cancel" {
		// The origin watcher would otherwise report this same cancellation again.
		if _, err := f.tx.Exec("UPDATE tasks SET reported='canceled' WHERE id=?", id); err != nil {
			return err
		}
	}
	if action == "continue" || action == "back" {
		return postPMProactive(f.tx, f.now, project, text, "", id)
	}
	_, err = insertMessage(f.tx, f.now, "pm:"+project, "pm", "text", map[string]any{"taskId": id, "text": text})
	return err
}
