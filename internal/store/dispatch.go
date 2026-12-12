package store

import "database/sql"

// A batch belongs to one CreateTasks transaction, even when a parent is reused.
type dispatchBatch []map[string]any

func (b *dispatchBatch) add(id, title, to, note string, criteria int) {
	*b = append(*b, map[string]any{"taskId": id, "title": title, "to": to, "note": note, "criteria": criteria})
}

func (b dispatchBatch) post(tx *sql.Tx, now int64, project string) error {
	kind, body := "dispatch_batch", map[string]any{"items": b}
	if len(b) == 1 {
		kind, body = "dispatch", b[0]
	}
	_, err := insertMessage(tx, now, "group:"+project, "pm", kind, body)
	return err
}

// Only new single cards opt in. Batches are new by definition. Keep the
// original recipient immutable and write the actual handoff in the same
// transaction as the task and run. Returning to the original clears the label.
func syncDispatch(tx *sql.Tx, project, task, to string) error {
	conv := "group:" + project
	if _, err := tx.Exec(`UPDATE messages SET body=CASE WHEN json_extract(body,'$.to')=?
		THEN json_remove(body,'$.reassignedTo') ELSE json_set(body,'$.reassignedTo',?) END
		WHERE conversation_id=? AND kind='dispatch' AND json_extract(body,'$.live')=1
		AND json_extract(body,'$.taskId')=?`, to, to, conv, task); err != nil {
		return err
	}
	_, err := tx.Exec(`UPDATE messages AS m SET body=CASE WHEN item.value ->> 'to'=?
		THEN json_remove(m.body,item.fullkey||'.reassignedTo')
		ELSE json_set(m.body,item.fullkey||'.reassignedTo',?) END
		FROM (SELECT messages.seq, j.fullkey, j.value FROM messages, json_each(messages.body,'$.items') j
		      WHERE conversation_id=? AND kind='dispatch_batch' AND j.value ->> 'taskId'=?) item
		WHERE m.seq=item.seq`, to, to, conv, task)
	return err
}
