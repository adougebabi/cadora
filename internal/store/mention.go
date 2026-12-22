package store

import (
	"database/sql"
	"errors"
	"fmt"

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
