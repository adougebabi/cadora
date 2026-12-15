package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"cadora/internal/model"
)

type waitNotice struct {
	cause string
	line  chatLine
}

// Only the engine's reset is a recovery estimate. The local retry timer
// remains visible in the evidence, never as a promise of recovery.
func (s *Store) limitNotice(task, spaceID, space, engine, source string, until int64, reset bool) waitNotice {
	why := "额度用尽"
	if source == "auth" {
		why = "鉴权失败，请检查登录状态或密钥"
	}
	if source == "429" || source == "rate_limit_event" {
		why = "触发了限流"
	}
	when := "我等引擎恢复可用后再试"
	if why == "额度用尽" {
		when = "没有明确的恢复时间，我等额度恢复可用后再试"
	}
	if reset && until > s.now() {
		when = "我等 " + atBeijing(until, "01-02 15:04") + " 重置后再试"
	}
	if w, manual, ok := apiLimitText(source); ok {
		why = w
		if manual != "" {
			when = manual
		}
	}
	return waitNotice{"limit:" + spaceID + ":" + engine + ":" + why, chatLine{TaskID: task, Text: fmt.Sprintf("%s 卡住了，%s 上的 %s %s，%s", task, space, engine, why, when)}}
}

// A continuous wait ends only on dispatch. Keep one message per cause even
// when the scheduler alternates between blockers or the server restarts.
func (n waitNotice) post(tx *sql.Tx, now int64, project, author string) error {
	// If the reason changes, keep the first speaker for the whole wait.
	var id, cause string
	var checks int
	err := tx.QueryRow(`SELECT m.id,m.author,w.cause,w.checks
  FROM task_waits w JOIN messages m ON m.id=w.message_id
  WHERE w.task_id=? ORDER BY w.cause=? DESC LIMIT 1`, n.line.TaskID, n.cause).Scan(&id, &author, &cause, &checks)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if cause != n.cause {
		m, err := insertMessage(tx, now, "group:"+project, author, "event", n.line.body(tx, project))
		if err != nil {
			return err
		}
		_, err = tx.Exec("INSERT INTO task_waits(task_id,cause,message_id) VALUES(?,?,?)", n.line.TaskID, n.cause, m.ID)
		return err
	}
	n.line.Text = strings.TrimSuffix(n.line.Text, "。") + fmt.Sprintf("（已检查 %d 次）", checks+1)
	m := model.Message{ID: id, ConversationID: "group:" + project, Author: author, Kind: "event", Body: n.line.body(tx, project)}
	addStatusUpdate(m.ConversationID, author, m.Kind, m.Body)
	formatPMBody(author, m.Kind, m.Body)
	voice(newSpeakers(tx), &m)
	if _, err = tx.Exec("UPDATE messages SET body=? WHERE id=?", encodeJSON(m.Body), id); err != nil {
		return err
	}
	_, err = tx.Exec("UPDATE task_waits SET checks=checks+1 WHERE task_id=? AND cause=?", n.line.TaskID, n.cause)
	return err
}

func announceStart(tx *sql.Tx, now int64, project, author string, line chatLine) error {
	var speaker string
	err := tx.QueryRow(`SELECT m.author FROM task_waits w JOIN messages m ON m.id=w.message_id
  WHERE w.task_id=? LIMIT 1`, line.TaskID).Scan(&speaker)
	if errors.Is(err, sql.ErrNoRows) {
		return say(tx, now, project, author, line)
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM task_waits WHERE task_id=?", line.TaskID); err != nil {
		return err
	}
	if speaker == author && line.DevRunID != "" {
		// The start becomes a live card. Keep the wait resolution visible as its own event.
		if err := say(tx, now, project, speaker, chatLine{TaskID: line.TaskID, Text: "我已继续处理 " + line.TaskID}); err != nil {
			return err
		}
	} else if speaker == author {
		line.Detail = line.Text
		line.Text = "我已继续处理 " + line.TaskID
	} else if err := say(tx, now, project, speaker, chatLine{TaskID: line.TaskID, Text: line.TaskID + " 已继续运行，我会跟进进度"}); err != nil {
		return err
	}
	return say(tx, now, project, author, line)
}
