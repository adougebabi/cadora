package store

import (
	"database/sql"
	"encoding/json"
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

// SetReplyTo makes a stored message (PM's reply) quote another message of the same conversation; "" does
// nothing.
func (s *Store) SetReplyTo(id, replyTo string) error {
	if id == "" || replyTo == "" {
		return nil
	}
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var conv string
		if err := tx.QueryRow("SELECT conversation_id FROM messages WHERE id=?", id).Scan(&conv); err != nil {
			return err
		}
		if err := checkReplyTo(tx, conv, replyTo); err != nil {
			return err
		}
		_, err := tx.Exec("UPDATE messages SET reply_to=? WHERE id=?", replyTo, id)
		return err
	})
}

// QuotedMessage is a stored message by id, for showing PM what he quoted (nil when it is gone).
func (s *Store) QuotedMessage(id string) *model.Message {
	var m model.Message
	var body, replyTo string
	if err := s.db.QueryRow("SELECT "+messageColumns+" FROM messages WHERE id=?", id).Scan(&m.ID, &m.ConversationID, &m.Author, &m.Kind, &m.At, &body, &replyTo); err != nil {
		return nil
	}
	m.Body = map[string]any{}
	json.Unmarshal([]byte(body), &m.Body)
	if replyTo != "" {
		m.Body["replyToMessageId"] = replyTo
	}
	return &m
}

// DecisionQuestion is the question of a decision card ("" when there is none).
func (s *Store) DecisionQuestion(id string) string {
	var q string
	s.db.QueryRow("SELECT question FROM decisions WHERE id=?", id).Scan(&q)
	return q
}
