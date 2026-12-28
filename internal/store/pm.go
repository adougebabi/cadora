package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// ---------- messages PM updates in place ----------

// UpdateMessage replaces the kind-specific fields of a message (PM's live progress line).
func (s *Store) UpdateMessage(id string, body map[string]any) error {
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var author, kind, conv string
		if err := tx.QueryRow("SELECT author, kind, conversation_id FROM messages WHERE id=?", id).Scan(&author, &kind, &conv); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return notFound("message", id)
			}
			return err
		}
		formatPMBody(author, kind, body)
		scopeBody(tx, conv, author, body)
		_, err := tx.Exec("UPDATE messages SET body=? WHERE id=?", encodeJSON(body), id)
		return err
	})
}

// ---------- PM memory ----------

type PMState struct {
	Summary       string   `json:"summary"`
	Version       int      `json:"version"`
	SummarizedSeq int64    `json:"-"`
	ProgressLog   []string `json:"progressLog"`
}

func (s *Store) PMState(projectID string) (*PMState, error) {
	st := &PMState{ProgressLog: []string{}}
	var log string
	err := s.db.QueryRow("SELECT summary, version, summarized_seq, progress_log FROM pm_state WHERE project_id=?", projectID).Scan(&st.Summary, &st.Version, &st.SummarizedSeq, &log)
	if errors.Is(err, sql.ErrNoRows) {
		return st, nil
	}
	decodeJSON(log, &st.ProgressLog)
	return st, err
}

// SaveSummary stores a new rolling summary and keeps the old version for looking back (design §7.4).
func (s *Store) SaveSummary(projectID, summary string, upToSeq int64) error {
	return s.write(nil, func(tx *sql.Tx) error {
		var v int
		tx.QueryRow("SELECT version FROM pm_state WHERE project_id=?", projectID).Scan(&v)
		v++
		now := s.now()
		if _, err := tx.Exec(`INSERT INTO pm_state(project_id,summary,version,summarized_seq,updated) VALUES(?,?,?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET summary=excluded.summary, version=excluded.version, summarized_seq=excluded.summarized_seq, updated=excluded.updated`,
			projectID, summary, v, upToSeq, now); err != nil {
			return err
		}
		_, err := tx.Exec("INSERT INTO pm_summaries(project_id,version,summary,at) VALUES(?,?,?,?)", projectID, v, summary, now)
		return err
	})
}

// LogProgress appends one line to PM's progress log (kept short: the last 30 lines).
func (s *Store) LogProgress(projectID, line string) error {
	return s.write(nil, func(tx *sql.Tx) error {
		var raw string
		tx.QueryRow("SELECT progress_log FROM pm_state WHERE project_id=?", projectID).Scan(&raw)
		var lines []string
		decodeJSON(raw, &lines)
		lines = append(lines, line)
		if len(lines) > 30 {
			lines = lines[len(lines)-30:]
		}
		_, err := tx.Exec(`INSERT INTO pm_state(project_id,progress_log,updated) VALUES(?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET progress_log=excluded.progress_log, updated=excluded.updated`, projectID, encodeJSON(lines), s.now())
		return err
	})
}

// UnsummarizedCount is how many PM-chat messages came after the last summary (system notices left out:
// they are not the conversation and must not trigger a rewrite).
func (s *Store) UnsummarizedCount(projectID string) (int, int64, error) {
	st, err := s.PMState(projectID)
	if err != nil {
		return 0, 0, err
	}
	var n int
	var maxSeq sql.NullInt64
	err = s.db.QueryRow("SELECT COUNT(*) FILTER (WHERE "+notSystemNotice+"), MAX(seq) FROM messages WHERE conversation_id=? AND seq>?", "pm:"+projectID, st.SummarizedSeq).Scan(&n, &maxSeq)
	return n, maxSeq.Int64, err
}

// RecentMessages returns the last n messages of a conversation, oldest first, leaving out system notices
// (IsSystemNotice): PM's window holds what the person and PM said, not the queue's status lines.
func (s *Store) RecentMessages(conversationID string, n int) ([]model.Message, error) {
	msgs, err := s.Messages(conversationID)
	if err != nil {
		return nil, err
	}
	all := msgs[:0]
	for _, m := range msgs {
		if !IsSystemNotice(m) {
			all = append(all, m)
		}
	}
	if len(all) > n {
		all = all[len(all)-n:]
	}
	return all, nil
}

// ChatWindow returns the conversation's tail for PM, oldest first, without system notices, holding at least
// least messages (when there are that many) and fewer than least+step. Its first message only moves forward
// step messages at a time — not one per new message as a sliding window would — so between those jumps the
// history PM is sent only grows at the end and the model provider's prefix cache keeps matching it.
func (s *Store) ChatWindow(conversationID string, least, step int) ([]model.Message, error) {
	msgs, _, err := s.ChatWindowAt(conversationID, least, step)
	return msgs, err
}

// ChatWindowAt is ChatWindow plus when the window's start last moved: the time of the message whose arrival
// moved it there (the first message's time while it has never moved; 0 for an empty conversation). PM shows
// the summary, facts and constraints as they stood then, so they change only together with the history and
// the prompt prefix stays cacheable in between.
func (s *Store) ChatWindowAt(conversationID string, least, step int) ([]model.Message, int64, error) {
	all, err := s.RecentMessages(conversationID, int(^uint(0)>>1))
	if err != nil || len(all) == 0 {
		return all, 0, err
	}
	if step < 1 {
		step = 1
	}
	if len(all) <= least {
		return all, all[0].At, nil
	}
	start := (len(all) - least) / step * step
	return all[start:], all[start+least-1].At, nil
}

// SummaryAt is the rolling summary as it stood at the given time ("" when none was written by then).
func (s *Store) SummaryAt(projectID string, at int64) (string, error) {
	var out string
	err := s.db.QueryRow("SELECT summary FROM pm_summaries WHERE project_id=? AND at<=? ORDER BY version DESC LIMIT 1", projectID, at).Scan(&out)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return out, err
}

// ---------- constraints: the person's own words, never summarised ----------

type Constraint struct {
	ID      string `json:"id"`
	Text    string `json:"text"`
	Created int64  `json:"-"`
}

func (s *Store) AddConstraint(projectID, text, sourceMsg string) (*Constraint, error) {
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > 500 {
		return nil, fail(400, "INVALID", "constraint must be 1 to 500 characters")
	}
	var c Constraint
	err := s.write(nil, func(tx *sql.Tx) error {
		var n int
		tx.QueryRow("SELECT COUNT(*) FROM constraints WHERE project_id=? AND text=? AND state='active' AND kind='constraint'", projectID, text).Scan(&n)
		if n > 0 {
			c = Constraint{Text: text}
			return nil
		}
		id, err := nextFreeID(tx, "constraint", "K-", "constraints")
		if err != nil {
			return err
		}
		c = Constraint{ID: id, Text: text}
		_, err = tx.Exec("INSERT INTO constraints(id,project_id,text,source_msg_id,created) VALUES(?,?,?,?,?)", id, projectID, text, sourceMsg, s.now())
		return err
	})
	return &c, err
}

func (s *Store) Constraints(projectID string) ([]Constraint, error) {
	rows, err := s.db.Query("SELECT id, text, created FROM constraints WHERE project_id=? AND state='active' AND kind='constraint' ORDER BY created", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Constraint{}
	for rows.Next() {
		var c Constraint
		if err := rows.Scan(&c.ID, &c.Text, &c.Created); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ---------- notes to a bot ----------

// AddTaskNote appends the person's words to a task's brief; the bot's next run reads them.
func (s *Store) AddTaskNote(taskID, note string) error {
	note = strings.TrimSpace(note)
	if note == "" {
		return fail(400, "INVALID", "note is empty")
	}
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE tasks SET brief = brief || ?, updated=? WHERE id=?", fmt.Sprintf("\n\n## 你的补充说明\n%s", note), s.now(), taskID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("task", taskID)
		}
		return nil
	})
}

// AskDecision records a question PM puts to the person (no automatic effect when answered).
func (s *Store) AskDecision(projectID, taskID, question string, opts []model.Option) (*model.Decision, error) {
	return s.AskPMDecision(projectID, taskID, question, "", opts, nil)
}

// AskPMDecision posts an optional direct-chat draft and its decision atomically.
func (s *Store) AskPMDecision(projectID, taskID, question, situation string, opts []model.Option, draft *model.Message) (*model.Decision, error) {
	return s.askPMDecision(projectID, taskID, question, situation, opts, draft, false)
}

// AskPMDecisionReversible asks like AskPMDecision, for a decision whose recommended option can be undone
// afterwards (reassign, switch bot, retry, reorder): if he has not answered within the project's decision
// timeout, the recommended option is taken by itself (AutoDecisions) and PM tells him. Without a
// recommended option, or with the timeout off, it waits like any other decision.
func (s *Store) AskPMDecisionReversible(projectID, taskID, question, situation string, opts []model.Option) (*model.Decision, error) {
	return s.askPMDecision(projectID, taskID, question, situation, opts, nil, true)
}

func (s *Store) askPMDecision(projectID, taskID, question, situation string, opts []model.Option, draft *model.Message, reversible bool) (*model.Decision, error) {
	question = strings.TrimSpace(question)
	if question == "" || len(opts) < 2 || len(opts) > 4 {
		return nil, fail(400, "INVALID", "a decision needs a question and 2 to 4 options")
	}
	seen := make(map[string]bool)
	for i := range opts {
		opts[i].Label = strings.TrimSpace(opts[i].Label)
		if opts[i].ID == "" {
			opts[i].ID = fmt.Sprintf("o%d", i+1)
		}
		if opts[i].Label == "" || seen[opts[i].ID] {
			return nil, fail(400, "INVALID", "decision options need labels and distinct ids")
		}
		seen[opts[i].ID] = true
	}
	var d model.Decision
	err := s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		if foreign, err := foreignIDs(tx, projectID, taskID); err != nil {
			return err
		} else if len(foreign) > 0 {
			return fail(400, "INVALID", "%s 不是这个项目的任务", taskID)
		}
		d = model.Decision{Kind: "pm", ProjectID: projectID, TaskID: taskID, Question: question, Options: opts, CreatedAt: s.now()}
		if reversible && recommendedOption(opts) != nil {
			if h := decisionTimeout(tx, projectID); h > 0 {
				d.AutoAt = d.CreatedAt + int64(h)*3600*1000
			}
		}
		return insertDecisionCard(tx, &d, "", strings.TrimSpace(situation), draft)
	})
	return &d, err
}

// SetBotActivity updates what a bot is doing (PM while it thinks).
func (s *Store) SetBotActivity(botID, status, activity string) error {
	return s.write([]string{TopicBots}, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE bots SET status=?, activity=?, last_seen=? WHERE id=?", status, activity, s.now(), botID)
		return err
	})
}

// SystemNotices is what the flow currently reports for a project, for PM's turn state: the open queue
// stall (if any) and the newest distinct system notices of the PM chat from the last day, newest first.
func (s *Store) SystemNotices(projectID string, n int) (stuck string, recent []string, err error) {
	err = s.db.QueryRow("SELECT queue_stuck_summary FROM pm_state WHERE project_id=?", projectID).Scan(&stuck)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", nil, err
	}
	rows, err := s.db.Query(`SELECT json_extract(body,'$.text') FROM messages
 WHERE conversation_id=? AND NOT (`+notSystemNotice+`) AND at>=? ORDER BY seq DESC LIMIT 50`,
		"pm:"+projectID, s.now()-24*3600*1000)
	if err != nil {
		return stuck, nil, err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() && len(recent) < n {
		var text sql.NullString
		if err := rows.Scan(&text); err != nil {
			return stuck, nil, err
		}
		if t := strings.TrimSpace(text.String); t != "" && !seen[t] {
			seen[t] = true
			recent = append(recent, t)
		}
	}
	return stuck, recent, rows.Err()
}

// Keep both representations of a direct-chat draft in sync. The inbox keeps
// the original options for auditing, but answered messages expose none.
func updatePMCards(tx *sql.Tx, project, id string, fields map[string]any) error {
	fields["options"] = []model.Option{}
	return patchPMCards(tx, project, id, fields)
}

func patchPMCards(tx *sql.Tx, project, id string, fields map[string]any) error {
	_, err := tx.Exec(`UPDATE messages SET body=json_patch(body,?)
 WHERE conversation_id IN (?,?) AND author='pm' AND kind IN ('text','decision')
 AND json_extract(body,'$.decisionId')=?`, encodeJSON(fields), "pm:"+project, "group:"+project, id)
	return err
}

func answerPMCard(tx *sql.Tx, d *model.Decision, chosen model.Option, at int64, draft bool) error {
	ids, names := []string{}, []string{}
	if d.TaskID != "" {
		ids = append(ids, d.TaskID)
		var name string
		err := tx.QueryRow(`SELECT b.name FROM tasks t JOIN bots b ON b.id=t.bot_id WHERE t.id=? AND t.project_id=?`, d.TaskID, d.ProjectID).Scan(&name)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if name != "" {
			names = append(names, name)
		}
	}
	d.PMAnswer = &model.PMAnswer{ChosenLabel: chosen.Label, ChosenAt: at, TaskIDs: ids, BotNames: names}
	d.Options = []model.Option{}
	fields := map[string]any{"chosen": chosen.ID, "chosenLabel": chosen.Label, "chosenAt": at}
	if !draft {
		fields["taskIds"], fields["botNames"] = ids, names
	}
	return updatePMCards(tx, d.ProjectID, d.ID, fields)
}

// finishPMDraft also closes the inbox entry for verbal approval.
// existing are tasks the draft matched instead of creating them again.
func finishPMDraft(tx *sql.Tx, now int64, project, id string, ids, names, existing []string) error {
	fields := map[string]any{"resolved": true, "taskIds": ids, "botNames": names, "existingTaskIds": existing}
	res, err := tx.Exec("UPDATE decisions SET state='answered',choice='build' WHERE id=? AND project_id=? AND kind='pm' AND state='open'", id, project)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n > 0 {
		fields["chosen"], fields["chosenLabel"], fields["chosenAt"] = "build", "没问题，开工吧", now
	}
	return updatePMCards(tx, project, id, fields)
}

// PMDraftByDecision resolves a card click within its project, including completed drafts.
func (s *Store) PMDraftByDecision(project, decisionID string) (*model.Message, error) {
	rows, err := s.db.Query(`SELECT `+messageColumns+` FROM messages
 WHERE conversation_id IN (?,?) AND author='pm' AND kind='text'
 AND json_extract(body,'$.decisionId')=? AND json_extract(body,'$.draftState') IN ('open','created')`,
		"pm:"+project, "group:"+project, decisionID)
	if err != nil {
		return nil, err
	}
	ms, err := s.scanMessages(rows)
	if err != nil || len(ms) == 0 {
		return nil, err
	}
	return &ms[0], nil
}

// ClaimPMRetry consumes the button once, under the same write lock as message
// updates. A failed retry will publish its own button on the new reply.
func (s *Store) ClaimPMRetry(conv, replyID string) (*model.Message, error) {
	var m model.Message
	err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var body string
		err := tx.QueryRow(`SELECT u.id,u.conversation_id,u.author,u.kind,u.at,u.body
 FROM messages r JOIN messages u ON u.id=json_extract(r.body,'$.retryOf')
 WHERE r.id=? AND r.conversation_id=? AND u.conversation_id=r.conversation_id
 AND r.author='pm' AND r.kind='text' AND u.author='user' AND u.kind='text'
 AND json_extract(r.body,'$.replyStatus') IN ('error','read_error','unconfirmed','interrupted')`, replyID, conv).
			Scan(&m.ID, &m.ConversationID, &m.Author, &m.Kind, &m.At, &body)
		if errors.Is(err, sql.ErrNoRows) {
			return fail(409, "RETRY_UNAVAILABLE", "这条回复已重试或无法重试")
		}
		if err != nil {
			return err
		}
		decodeJSON(body, &m.Body)
		_, err = tx.Exec("UPDATE messages SET body=json_remove(body,'$.retryOf') WHERE id=?", replyID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &m, nil
}
