package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// Group chat @: who can be mentioned and whether a mentioned bot is "on duty" (T-665 plan, T-680).
// On duty means: the bot belongs to the project, is not deleted, is enabled, and — for anyone but the PM —
// its bound space and engine could take work right now, in the same terms as dispatch
// (dispatchBinding.unavailable). Whether the bot is doing a task at the moment does not matter: busy and
// taskId are only shown in the picker. Read only: nothing here touches tasks, runs or dispatch.

// MentionCandidate is one bot the group chat composer can @.
type MentionCandidate struct {
	BotID    string       `json:"botId"`
	Name     string       `json:"name"`
	Role     string       `json:"role"`
	IsPM     bool         `json:"isPM"`
	Avatar   model.Avatar `json:"avatar"`
	Busy     bool         `json:"busy"`
	TaskID   string       `json:"taskId,omitempty"`
	Activity string       `json:"activity"`
}

// Acknowledgement templates for an @ to a bot other than the PM (T-665 §4). The bot "says" them in the
// first person; they are filled in on the server and never call a model, so they must not promise work.
const (
	// MentionAckPlanReply: the message quoted a plan card and was recorded as a reply to it (task, version).
	MentionAckPlanReply = "收到，已记为 %s 方案 v%d 的回复 👀 我不会因此马上改方案，等你在方案详情点「按答复完善方案」时一起处理。"
	// MentionAckPlanReplyPending: as MentionAckPlanReply while a new version is being written (task ready/designing).
	MentionAckPlanReplyPending = "收到，已记为 %s 方案 v%d 的回复 👀 我不会因此马上改方案，请等新版发出后，在方案详情看是否还需要交给我处理。"
	// MentionAckBusy: the bot is doing a task (its id).
	MentionAckBusy = "收到，我看到了 👀 我手上正在做 %s，这条不会打断它，也不会让我去改东西；要我调整的话，请到任务页点「插话」，或者跟 PM 说。"
	// MentionAckIdle: the bot is not doing a task.
	MentionAckIdle = "收到，我看到了 👀 这条只是确认已读，我不会因此开始干活；要安排事情请跟 PM 说。"
	// MentionUnavailable: PM says the bot (name) cannot take it now (reason) and that nothing was passed on.
	// One sentence (clauses joined by ；): PM's message formatter keeps only the first sentence of an event
	// with a detail, and detail holds the raw reason.
	MentionUnavailable = "@%s 现在不可用（%s），这条没有转给它，它恢复后也不会自动补发；%s要安排事情可以直接跟我说。"
	// MentionUnavailablePlanReply goes into MentionUnavailable when the message was filed as a plan reply.
	MentionUnavailablePlanReply = "这条已记为 %s 方案 v%d 的回复，仍会在「按答复完善方案」时带上；"
)

// mentionRunKind is the run kind a bot of role takes (dev, design, verify and plan bots take runs of the
// same name), so availability is checked the way dispatch checks it.
func mentionRunKind(role string) string { return role }

type mentionBot struct {
	role             string
	deleted, enabled bool
}

// mentionTarget reports whether botID can be @-ed in projectID's group chat right now, and if not, why
// (in Chinese, naming the space and engine when the binding is the problem).
func mentionTarget(q dbq, projectID, botID string) (ok bool, reason string) {
	var b mentionBot
	var project string
	err := q.QueryRow("SELECT project_id, role, deleted, enabled FROM bots WHERE id=?", botID).
		Scan(&project, &b.role, &b.deleted, &b.enabled)
	if errors.Is(err, sql.ErrNoRows) || err == nil && project != projectID {
		return false, "不是本项目的 bot"
	}
	if err != nil {
		return false, "读取 bot 失败"
	}
	return b.onDuty(q, botID)
}

func (b mentionBot) onDuty(q dbq, botID string) (bool, string) {
	switch {
	case b.deleted:
		return false, "bot 已删除"
	case !b.enabled:
		return false, "bot 已停用"
	case b.role == "pm":
		return true, "" // runs in the server process, not on a space
	}
	binding, err := readDispatchBinding(q, botID)
	if err != nil {
		return false, "读取 bot 的引擎绑定失败"
	}
	if reason := binding.unavailable(q, botID, mentionRunKind(b.role)); reason != "" {
		return false, reason
	}
	return true, ""
}

// MentionCandidates lists the bots of projectID that can be @-ed now: PM first, the rest by position.
// Idle bots on duty are listed too; bots that are not on duty are left out.
func (s *Store) MentionCandidates(projectID string) ([]MentionCandidate, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT id, name, role, avatar, status, current_task_id, activity FROM bots
		WHERE project_id=? AND deleted=0 AND enabled
		ORDER BY role='pm' DESC, position, id`, projectID)
	if err != nil {
		return nil, err
	}
	var listed []MentionCandidate
	for rows.Next() {
		var c MentionCandidate
		var avatar, status string
		if err := rows.Scan(&c.BotID, &c.Name, &c.Role, &avatar, &status, &c.TaskID, &c.Activity); err != nil {
			rows.Close()
			return nil, err
		}
		decodeJSON(avatar, &c.Avatar)
		c.IsPM = c.Role == "pm"
		c.Busy = status == "working" && c.TaskID != ""
		listed = append(listed, c)
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []MentionCandidate{}
	for _, c := range listed {
		if ok, _ := (mentionBot{role: c.Role, enabled: true}).onDuty(s.db, c.BotID); ok {
			out = append(out, c)
		}
	}
	return out, nil
}

// IsPMBot reports whether botID is projectID's PM bot (not deleted).
func (s *Store) IsPMBot(projectID, botID string) (bool, error) {
	var pm bool
	err := s.db.QueryRow("SELECT role='pm' FROM bots WHERE id=? AND project_id=? AND deleted=0", botID, projectID).Scan(&pm)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read bot %s: %w", botID, err)
	}
	return pm, nil
}

// checkMention validates a group chat @ before the message is stored: a group conversation, a bot named,
// and that bot belongs to the conversation's project and is not deleted. Whether it is on duty is not
// checked here: an @ to a bot that went offline is kept and answered by AckMention.
func (s *Store) checkMention(conversationID, to, intent string) error {
	switch intent {
	case "":
		return nil
	case MentionIntent:
	default:
		return fail(400, "INVALID", "intent 只能是空或 mention")
	}
	project, group := strings.CutPrefix(conversationID, "group:")
	if !group || project == "" {
		return fail(400, "INVALID", "只有群聊里能 @ bot")
	}
	if to == "" {
		return fail(400, "INVALID", "@ 消息要写明发给哪个 bot")
	}
	var owner string
	var deleted bool
	err := s.db.QueryRow("SELECT project_id, deleted FROM bots WHERE id=?", to).Scan(&owner, &deleted)
	if errors.Is(err, sql.ErrNoRows) || err == nil && owner != project {
		return fail(400, "INVALID", "%s 不是这个项目的 bot，不能在这里 @ 它", to)
	}
	if err != nil {
		return err
	}
	if deleted {
		return fail(400, "INVALID", "这个 bot 已删除，不能再 @ 它")
	}
	return nil
}

// AckMention answers a group chat @ (intent mention) to a bot other than the PM, in one write: the bot
// acknowledges it with a fixed text quoting it when it is on duty, otherwise PM says why it is not and that
// the message was not passed on. It never touches runs or steers, never writes tasks and never drives the
// bot: the acknowledgement only says it was seen. An @ already answered is not answered again. It returns
// the message posted, nil when there was nothing to post (already answered, not a mention, or to the PM).
func (s *Store) AckMention(messageID string) (*model.Message, error) {
	var out *model.Message
	err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var conv, author, raw string
		err := tx.QueryRow("SELECT conversation_id, author, body FROM messages WHERE id=?", messageID).Scan(&conv, &author, &raw)
		if errors.Is(err, sql.ErrNoRows) {
			return fail(404, "NOT_FOUND", "message %s not found", messageID)
		}
		if err != nil {
			return err
		}
		body := map[string]any{}
		decodeJSON(raw, &body)
		intent, _ := body["intent"].(string)
		botID, _ := body["to"].(string)
		project, group := strings.CutPrefix(conv, "group:")
		if author != "user" || intent != MentionIntent || botID == "" || !group {
			return nil
		}
		var done string
		err = tx.QueryRow("SELECT id FROM messages WHERE conversation_id=? AND json_extract(body,'$.ackOf')=? LIMIT 1", conv, messageID).Scan(&done)
		if err == nil {
			return nil // answered already
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var name, role, status, current string
		err = tx.QueryRow("SELECT name, role, status, COALESCE(current_task_id,'') FROM bots WHERE id=?", botID).Scan(&name, &role, &status, &current)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if role == "pm" {
			return nil // PM answers it in its own turn
		}
		if name == "" {
			name = botID
		}
		var planTask string
		var planVersion int
		err = tx.QueryRow("SELECT task_id, version FROM plan_answers WHERE message_id=?", messageID).Scan(&planTask, &planVersion)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}

		var m model.Message
		if ok, reason := mentionTarget(tx, project, botID); !ok {
			plan := ""
			if planTask != "" {
				plan = fmt.Sprintf(MentionUnavailablePlanReply, planTask, planVersion)
			}
			text := fmt.Sprintf(MentionUnavailable, name, reason, plan)
			b := map[string]any{"text": text, "to": botID, "ackOf": messageID, "unavailable": true, "detail": reason}
			if planTask != "" {
				b["taskId"], b["planVersion"] = planTask, planVersion
			}
			if m, err = insertMessage(tx, s.now(), conv, "pm", "event", b); err != nil {
				return err
			}
			out = &m
			return nil
		}

		b := map[string]any{"to": "user", "ackOf": messageID, "ack": true}
		switch {
		case planTask != "":
			text := MentionAckPlanReply
			// Only the plan task's state is read, to say whether a new version is being written.
			var state string
			if err := tx.QueryRow("SELECT state FROM tasks WHERE id=?", planTask).Scan(&state); err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if state == "ready" || state == "designing" {
				text = MentionAckPlanReplyPending
			}
			b["text"] = fmt.Sprintf(text, planTask, planVersion)
			b["taskId"], b["planVersion"] = planTask, planVersion
		case status == "working" && current != "":
			b["text"] = fmt.Sprintf(MentionAckBusy, current)
		default:
			b["text"] = MentionAckIdle
		}
		if m, err = insertMessage(tx, s.now(), conv, "bot:"+botID, "text", b); err != nil {
			return err
		}
		if err := setReplyTo(tx, &m, messageID); err != nil {
			return err
		}
		out = &m
		return nil
	})
	return out, err
}
