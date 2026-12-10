package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// Topics announced to subscribers after writes. The web client invalidates its caches per topic.
const (
	TopicMessages = "messages"
	TopicTasks    = "tasks"
	TopicBots     = "bots"
	TopicProjects = "projects"
	TopicInbox    = "inbox"
	TopicSpaces   = "spaces"
)

func insertMessage(tx *sql.Tx, now int64, conv, author, kind string, body map[string]any) (model.Message, error) {
	id, err := nextID(tx, "message", "m")
	if err != nil {
		return model.Message{}, err
	}
	if body == nil {
		body = map[string]any{}
	}
	m := model.Message{ID: id, ConversationID: conv, Author: author, Kind: kind, At: now, Body: body}
	_, err = tx.Exec("INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,?,?,?,?,?)", m.ID, conv, author, kind, now, encodeJSON(body))
	return m, err
}

func validConversation(id string) bool {
	if id == "inbox" {
		return true
	}
	kind, project, ok := strings.Cut(id, ":")
	return ok && project != "" && (kind == "pm" || kind == "group")
}

// PostUserMessage stores what the person typed. `to` addresses a bot in a group (an @mention).
func (s *Store) PostUserMessage(conversationID, text, to string) (*model.Message, error) {
	text = strings.TrimSpace(text)
	if !validConversation(conversationID) {
		return nil, fail(404, "NOT_FOUND", "conversation %s not found", conversationID)
	}
	if text == "" || utf8.RuneCountInString(text) > 4000 {
		return nil, fail(400, "INVALID", "message must be 1 to 4000 characters")
	}
	body := map[string]any{"text": text}
	if to != "" {
		if _, err := s.Bot(to); err != nil {
			return nil, err
		}
		body["to"] = to
	}
	var m model.Message
	err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var err error
		m, err = insertMessage(tx, s.now(), conversationID, "user", "text", body)
		return err
	})
	return &m, err
}

// PostMessage stores a message from a bot, PM, the inbox bot or the system.
func (s *Store) PostMessage(conversationID, author, kind string, body map[string]any) (*model.Message, error) {
	var m model.Message
	err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var err error
		m, err = insertMessage(tx, s.now(), conversationID, author, kind, body)
		return err
	})
	return &m, err
}

// MarkRead records that the person has seen a conversation up to its newest message.
func (s *Store) MarkRead(conversationID string) error {
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		_, err := tx.Exec(`INSERT INTO reads(conversation_id,last_seq) VALUES(?, COALESCE((SELECT MAX(seq) FROM messages WHERE conversation_id=?),0))
			ON CONFLICT(conversation_id) DO UPDATE SET last_seq=excluded.last_seq`, conversationID, conversationID)
		return err
	})
}

// BotPatch holds the fields a person may change on a bot.
type BotPatch struct {
	Name    *string       `json:"name"`
	Avatar  *model.Avatar `json:"avatar"`
	Enabled *bool         `json:"enabled"`
}

func (s *Store) UpdateBot(id string, p BotPatch) (*model.Bot, error) {
	if p.Name != nil {
		n := strings.TrimSpace(*p.Name)
		if n == "" || utf8.RuneCountInString(n) > 16 {
			return nil, fail(400, "INVALID", "name must be 1 to 16 characters")
		}
		p.Name = &n
	}
	if p.Avatar != nil && p.Avatar.Shape != "round" && p.Avatar.Shape != "squircle" && p.Avatar.Shape != "blob" {
		return nil, fail(400, "INVALID", "avatar shape must be round, squircle or blob")
	}
	err := s.write([]string{TopicBots, TopicMessages}, func(tx *sql.Tx) error {
		res, err := tx.Exec(`UPDATE bots SET
			name = COALESCE(?, name),
			avatar = COALESCE(?, avatar),
			enabled = COALESCE(?, enabled) WHERE id=?`,
			nullable(p.Name), nullableJSON(p.Avatar), nullable(p.Enabled), id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("bot", id)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Bot(id)
}

func nullable[T any](v *T) any {
	if v == nil {
		return nil
	}
	return *v
}

func nullableJSON(v any) any {
	if v == nil {
		return nil
	}
	switch x := v.(type) {
	case *model.Avatar:
		if x == nil {
			return nil
		}
	}
	return encodeJSON(v)
}

// SaveSettings merges a partial settings object into a project's settings and validates the result.
func (s *Store) SaveSettings(projectID string, patch json.RawMessage) (*model.Project, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	merged := map[string]any{}
	_ = json.Unmarshal([]byte(encodeJSON(p.Settings)), &merged)
	var in map[string]any
	if err := json.Unmarshal(patch, &in); err != nil {
		return nil, fail(400, "INVALID_JSON", "%v", err)
	}
	for k, v := range in {
		if _, known := merged[k]; !known {
			return nil, fail(400, "INVALID", "unknown setting %s", k)
		}
		merged[k] = v
	}
	var next model.ProjectSettings
	if err := json.Unmarshal([]byte(encodeJSON(merged)), &next); err != nil {
		return nil, fail(400, "INVALID", "%v", err)
	}
	switch {
	case next.MergeMode != "pr" && next.MergeMode != "direct":
		return nil, fail(400, "INVALID", "mergeMode must be pr or direct")
	case next.ApprovalTimeout != "wait" && next.ApprovalTimeout != "recommended" && next.ApprovalTimeout != "cancel":
		return nil, fail(400, "INVALID", "approvalTimeout must be wait, recommended or cancel")
	case next.ReworkCap < 1 || next.ReworkCap > 10 || next.HumanWipCap < 1 || next.HumanWipCap > 10:
		return nil, fail(400, "INVALID", "reworkCap and humanWipCap must be 1 to 10")
	case next.DailyBudget < 0:
		return nil, fail(400, "INVALID", "dailyBudget cannot be negative")
	}
	if next.DevSpaces == nil {
		next.DevSpaces = []string{}
	}
	if next.VerifySpaces == nil {
		next.VerifySpaces = []string{}
	}
	err = s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE projects SET settings=? WHERE id=?", encodeJSON(next), projectID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Project(projectID)
}

// TaskAction applies a person's action to a task.
// Interim (M0): states change directly here. M2 replaces this with the flow state machine and its checks.
func (s *Store) TaskAction(id, action string) (*model.Task, error) {
	t, err := s.Task(id)
	if err != nil {
		return nil, err
	}
	type step struct {
		from  []string
		to    string
		event string
	}
	steps := map[string]step{
		"approve": {[]string{"awaiting_approval"}, "done", "你通过了 " + id + " 的原型"},
		"merge":   {[]string{"awaiting_merge"}, "done", id + " 已合并"},
		"back":    {[]string{"awaiting_merge", "verifying", "awaiting_approval"}, "developing", id + " 被你打回"},
		"retry":   {nil, "ready", id + " 重新排队"},
		"skip":    {nil, "", ""},
		"cancel":  {nil, "canceled", id + " 已取消"},
	}
	st, ok := steps[action]
	if !ok || action == "skip" {
		return nil, fail(400, "INVALID", "unknown or not yet supported action %s", action)
	}
	if st.from != nil && !contains(st.from, t.State) {
		return nil, fail(409, "STATE", "%s is %s; %s is not possible now", id, t.State, action)
	}
	if t.State == "done" || t.State == "canceled" {
		return nil, fail(409, "STATE", "%s is already finished", id)
	}
	err = s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		rework := t.ReworkCount
		if action == "back" {
			rework++
		}
		if _, err := tx.Exec("UPDATE tasks SET state=?, rework_count=?, parked_reason='', updated=? WHERE id=?", st.to, rework, now, id); err != nil {
			return err
		}
		if action == "approve" {
			// Tasks that depend on this design are released by the scheduler (M2), not here.
			if err := setPrototypeState(tx, id, "approved"); err != nil {
				return err
			}
		}
		_, err := insertMessage(tx, now, "group:"+t.ProjectID, "system", "event", map[string]any{"text": st.event})
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func setPrototypeState(tx *sql.Tx, taskID, state string) error {
	rows, err := tx.Query("SELECT seq, body FROM messages WHERE kind='prototype'")
	if err != nil {
		return err
	}
	type upd struct {
		seq  int64
		body map[string]any
	}
	var ups []upd
	for rows.Next() {
		var seq int64
		var raw string
		rows.Scan(&seq, &raw)
		body := map[string]any{}
		decodeJSON(raw, &body)
		if body["taskId"] == taskID {
			body["state"] = state
			ups = append(ups, upd{seq, body})
		}
	}
	rows.Close()
	for _, u := range ups {
		if _, err := tx.Exec("UPDATE messages SET body=? WHERE seq=?", encodeJSON(u.body), u.seq); err != nil {
			return err
		}
	}
	return nil
}

// Decide records the person's choice on a decision and marks the decision cards in chats as chosen.
func (s *Store) Decide(id, optionID string) (*model.Decision, error) {
	var d model.Decision
	var opts string
	err := s.db.QueryRow("SELECT id,project_id,task_id,question,options,state FROM decisions WHERE id=?", id).Scan(&d.ID, &d.ProjectID, &d.TaskID, &d.Question, &opts, &d.State)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("decision", id)
	}
	if err != nil {
		return nil, err
	}
	decodeJSON(opts, &d.Options)
	if d.State != "open" {
		return nil, fail(409, "STATE", "decision %s is already answered", id)
	}
	var chosen *model.Option
	for i := range d.Options {
		if d.Options[i].ID == optionID {
			chosen = &d.Options[i]
		}
	}
	if chosen == nil {
		return nil, fail(400, "INVALID", "decision %s has no option %s", id, optionID)
	}
	err = s.write([]string{TopicMessages, TopicInbox, TopicTasks}, func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE decisions SET choice=?, state='answered' WHERE id=?", optionID, id); err != nil {
			return err
		}
		rows, err := tx.Query("SELECT seq, body FROM messages WHERE kind='decision'")
		if err != nil {
			return err
		}
		var seqs []int64
		var bodies []map[string]any
		for rows.Next() {
			var seq int64
			var raw string
			rows.Scan(&seq, &raw)
			body := map[string]any{}
			decodeJSON(raw, &body)
			if body["decisionId"] == id {
				body["chosen"] = optionID
				seqs, bodies = append(seqs, seq), append(bodies, body)
			}
		}
		rows.Close()
		for i := range seqs {
			if _, err := tx.Exec("UPDATE messages SET body=? WHERE seq=?", encodeJSON(bodies[i]), seqs[i]); err != nil {
				return err
			}
		}
		_, err = insertMessage(tx, s.now(), "group:"+d.ProjectID, "system", "event", map[string]any{"text": "你选择了「" + chosen.Label + "」：" + d.Question})
		return err
	})
	if err != nil {
		return nil, err
	}
	d.Choice, d.State = optionID, "answered"
	return &d, nil
}

// DismissInbox hides an informational inbox item (quota, space, debt reminders).
func (s *Store) DismissInbox(key string) error {
	kind, _, _ := strings.Cut(key, ":")
	if kind != "quota" && kind != "space" && kind != "debt" {
		return fail(400, "INVALID", "%s items go away when their task or decision is handled", kind)
	}
	return s.write([]string{TopicInbox}, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT OR REPLACE INTO inbox_dismissed(item_key, at) VALUES(?,?)", key, s.now())
		return err
	})
}
