package store

import (
	"database/sql"
	"errors"

	"cadora/internal/model"
)

// messageColumns is what scanMessages reads, in order. reply_to (v61) is returned as body.replyToMessageId.
const messageColumns = "id,conversation_id,author,kind,at,body,reply_to"

// checkReplyTo makes sure a quoted message exists in the same conversation when the reply is stored.
// It may disappear later; readers then show the quote as unavailable.
func checkReplyTo(tx *sql.Tx, conversationID, replyTo string) error {
	if replyTo == "" {
		return nil
	}
	var conv string
	err := tx.QueryRow("SELECT conversation_id FROM messages WHERE id=?", replyTo).Scan(&conv)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && conv != conversationID) {
		return fail(400, "INVALID", "引用的消息 %s 不在这个会话里", replyTo)
	}
	return err
}

// setReplyTo records which message a just-inserted reply quotes.
func setReplyTo(tx *sql.Tx, m *model.Message, replyTo string) error {
	if replyTo == "" {
		return nil
	}
	if _, err := tx.Exec("UPDATE messages SET reply_to=? WHERE id=?", replyTo, m.ID); err != nil {
		return err
	}
	m.Body["replyToMessageId"] = replyTo
	return nil
}
