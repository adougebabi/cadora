package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// Topics announced to subscribers after writes. The web client invalidates its caches per topic.
const (
	TopicMessages    = "messages"
	TopicTasks       = "tasks"
	TopicBots        = "bots"
	TopicProjects    = "projects"
	TopicInbox       = "inbox"
	TopicSpaces      = "spaces"
	TopicAutomations = "automations"
	TopicIssues      = "issues"
)

func insertMessage(tx *sql.Tx, now int64, conv, author, kind string, body map[string]any) (model.Message, error) {
	id, err := nextID(tx, "message", "m")
	if err != nil {
		return model.Message{}, err
	}
	if body == nil {
		body = map[string]any{}
	}
	if kind == "dispatch" {
		body["live"] = true
		dispatchBatch{body}.estimate(tx, strings.TrimPrefix(conv, "group:"))
	}
	addStatusUpdate(conv, author, kind, body)
	if author == "system" && strings.HasPrefix(conv, "group:") {
		author = "pm" // nothing speaks in a group without a speaker: the project's PM says it
	}
	formatPMBody(author, kind, body)
	m := model.Message{ID: id, ConversationID: conv, Author: author, Kind: kind, At: now, Body: body}
	voice(newSpeakers(tx), &m)
	scopeBody(tx, conv, author, body)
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
	return s.PostUserMessageWithImages(conversationID, text, to, nil)
}

// PostUserMessageWithImages is PostUserMessage with images added beforehand (AddImage). The message stores
// only the image ids; text may be empty when there is at least one image.
func (s *Store) PostUserMessageWithImages(conversationID, text, to string, images []string) (*model.Message, error) {
	return s.PostUserReply(conversationID, text, to, images, "")
}

// PostUserReply is PostUserMessageWithImages quoting another message of the same conversation (replyTo, "" for none).
func (s *Store) PostUserReply(conversationID, text, to string, images []string, replyTo string) (*model.Message, error) {
	return s.PostUserIntent(conversationID, text, to, images, replyTo, "")
}

// MentionIntent marks a group chat @ (T-665): the bot named in to only acknowledges it, unlike a note to a
// bot sent without an intent (the task page's 插话), which reaches its task.
const MentionIntent = "mention"

// PostUserIntent is PostUserReply with an intent ("" or MentionIntent). A mention must be sent in a group
// chat to a bot of that project that is not deleted; anything else is refused before it is stored.
func (s *Store) PostUserIntent(conversationID, text, to string, images []string, replyTo, intent string) (*model.Message, error) {
	original := text
	text = strings.TrimSpace(text)
	if !validConversation(conversationID) {
		return nil, fail(404, "NOT_FOUND", "conversation %s not found", conversationID)
	}
	if len(images) > MaxMessageImages {
		return nil, fail(400, "INVALID", "一条消息最多带 %d 张图片", MaxMessageImages)
	}
	if (text == "" && len(images) == 0) || utf8.RuneCountInString(text) > 4000 {
		return nil, fail(400, "INVALID", "message must be 1 to 4000 characters")
	}
	if err := s.checkMention(conversationID, to, intent); err != nil {
		return nil, err
	}
	body := map[string]any{"text": text}
	if intent != "" {
		body["intent"] = intent
	}
	if len(images) > 0 {
		body["images"] = append([]string(nil), images...)
	}
	if to != "" {
		if b, err := s.Bot(to); err != nil {
			return nil, err
		} else if b.Deleted {
			return nil, fail(400, "INVALID", "%s 已删除，不能再 @ 它", b.Name)
		}
		body["to"] = to
	}
	var m model.Message
	var filedPlanReply bool
	err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		if err := checkReplyTo(tx, conversationID, replyTo); err != nil {
			return err
		}
		var err error
		m, err = insertMessage(tx, s.now(), conversationID, "user", "text", body)
		if err == nil {
			err = setReplyTo(tx, &m, replyTo)
		}
		if err == nil {
			filedPlanReply, err = recordPlanDM(tx, m, original, replyTo)
		}
		if err != nil || len(images) == 0 {
			return err
		}
		return claimImages(tx, conversationID, m.ID, images)
	})
	if err != nil {
		return nil, err
	}
	if filedPlanReply {
		s.OnChange(TopicTasks)
	}
	s.expandImages(&m)
	return &m, nil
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
	Name        *string       `json:"name"`
	Avatar      *model.Avatar `json:"avatar"`
	Enabled     *bool         `json:"enabled"`
	Fallback    *string       `json:"fallbackEngine"` // engine key, or "" for none
	Engine      *string       `json:"engineKey"`
	EngineSpace *string       `json:"engineSpaceId"`
	Levels      *[]string     `json:"levels"` // task sizes it takes from the pool; empty: any
	// Tiers replaces the bot's model ladder (small/medium/large → model, effort). Switching the engine
	// without sending tiers clears the ladder: another engine's model names mean nothing.
	Tiers *map[string]model.ModelTier `json:"tiers"`
}

func (s *Store) UpdateBot(id string, p BotPatch) (*model.Bot, error) {
	if p.EngineSpace != nil && p.Engine == nil {
		return nil, fail(400, "INVALID", "engineSpaceId and engineKey must be supplied together")
	}
	if p.Name != nil {
		n := strings.TrimSpace(*p.Name)
		if n == "" || utf8.RuneCountInString(n) > 16 {
			return nil, fail(400, "INVALID", "name must be 1 to 16 characters")
		}
		p.Name = &n
	}
	var levels any
	if p.Levels != nil {
		clean := []string{}
		for _, l := range *p.Levels {
			if l != "small" && l != "medium" && l != "large" {
				return nil, fail(400, "INVALID", "levels are small, medium or large")
			}
			if !contains(clean, l) {
				clean = append(clean, l)
			}
		}
		levels = encodeJSON(clean)
	}
	if p.Fallback != nil && *p.Fallback != "" && !s.knownEngine(*p.Fallback) {
		return nil, fail(400, "INVALID", "unknown fallback engine %s", *p.Fallback)
	}
	var tiers any
	if p.Tiers != nil {
		clean := map[string]model.ModelTier{}
		for size, t := range *p.Tiers {
			if size != "small" && size != "medium" && size != "large" {
				return nil, fail(400, "INVALID", "tiers are small, medium or large")
			}
			t.Model, t.Effort = strings.TrimSpace(t.Model), strings.TrimSpace(t.Effort)
			if len(t.Model) > 80 || strings.ContainsAny(t.Model, " \t\n\"'`$;|&") {
				return nil, fail(400, "INVALID", "model name %q is not valid", t.Model)
			}
			if t.Model != "" || t.Effort != "" {
				clean[size] = t
			}
		}
		tiers = encodeJSON(clean)
	}
	var engineLabelNew any
	if p.Engine != nil {
		if !s.knownEngine(*p.Engine) {
			return nil, fail(400, "INVALID", "unknown engine %s (not defined in Settings and no space reports it)", *p.Engine)
		}
		engineLabelNew = engineLabel(*p.Engine)
	}
	if p.Avatar != nil && p.Avatar.Look != nil {
		l := p.Avatar.Look
		if l.Hair < 0 || l.Hair >= 4 || l.Color < 0 || l.Color >= 5 || l.Item < 0 || l.Item >= 8 ||
			l.Face < 0 || l.Face >= 3 || l.Skin < 0 || l.Skin >= 5 || l.Eye < 0 || l.Eye >= 4 || l.Blush < 0 || l.Blush >= 3 {
			return nil, fail(400, "INVALID", "invalid avatar look")
		}
	}
	if p.Avatar != nil && p.Avatar.Shape != "round" && p.Avatar.Shape != "squircle" && p.Avatar.Shape != "blob" {
		return nil, fail(400, "INVALID", "avatar shape must be round, squircle or blob")
	}
	err := s.write([]string{TopicBots, TopicMessages}, func(tx *sql.Tx) error {
		for _, key := range []*string{p.Engine, p.Fallback} {
			if key != nil {
				if err := validateBotEngine(tx, *key); err != nil {
					return err
				}
			}
		}
		if p.Engine != nil || p.Fallback != nil {
			var role string
			tx.QueryRow("SELECT role FROM bots WHERE id=?", id).Scan(&role)
			if err := pmEngineAllowed(role, p.Engine, p.Fallback); err != nil {
				return err
			}
		}
		var space any
		if p.Engine != nil {
			var projectID string
			var current sql.NullString
			err := tx.QueryRow("SELECT project_id, engine_space_id FROM bots WHERE id=? AND deleted=0", id).Scan(&projectID, &current)
			if errors.Is(err, sql.ErrNoRows) {
				return notFound("bot", id)
			}
			if err != nil {
				return err
			}
			space, err = botBindingSpace(tx, projectID, *p.Engine, p.EngineSpace, current)
			if err != nil {
				return err
			}
		}
		res, err := tx.Exec(`UPDATE bots SET
			name = COALESCE(?, name),
			avatar = COALESCE(?, avatar),
			enabled = COALESCE(?, enabled),
			fallback_engine = COALESCE(?, fallback_engine),
			engine = COALESCE(?, engine),
			engine_key = COALESCE(?, engine_key),
			engine_space_id = COALESCE(?, engine_space_id),
			levels = COALESCE(?, levels),
			tiers = COALESCE(?, CASE WHEN ? <> engine_key THEN '{}' ELSE tiers END) WHERE id=? AND deleted=0`,
			nullable(p.Name), nullableJSON(p.Avatar), nullable(p.Enabled), nullable(p.Fallback), engineLabelNew, nullable(p.Engine), space, levels, tiers, nullable(p.Engine), id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("bot", id)
		}
		if p.Tiers != nil {
			if err := validateTierEfforts(tx, id); err != nil {
				return err
			}
		}
		if p.Engine != nil {
			// A fallback equal to the new engine means nothing.
			tx.Exec("UPDATE bots SET fallback_engine='' WHERE id=? AND fallback_engine=?", id, *p.Engine)
			// Runs waiting for the old engine's quota now wait for the new engine (the sweep resumes them
			// as soon as the bound space can run it). Queued runs already follow the bot's engine.
			if _, err := tx.Exec("UPDATE runs SET engine=? WHERE bot_id=? AND state='suspended'", engineLabelNew, id); err != nil {
				return err
			}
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
		if k == "designStage" {
			b, ok := v.(bool)
			if !ok {
				return nil, fail(400, "INVALID", "designStage must be boolean")
			}
			if _, hasMode := in["designMode"]; !hasMode {
				if b {
					merged["designMode"] = model.DesignModePrototype
				} else {
					merged["designMode"] = model.DesignModeOff
				}
			}
			continue
		}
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
	case next.DesignMode != model.DesignModeCode && next.DesignMode != model.DesignModePrototype && next.DesignMode != model.DesignModeOff:
		return nil, fail(400, "INVALID", "designMode must be code, prototype or off")
	case next.MergeMode != "pr" && next.MergeMode != "direct":
		return nil, fail(400, "INVALID", "mergeMode must be pr or direct")
	case next.ApprovalTimeout != "wait" && next.ApprovalTimeout != "recommended" && next.ApprovalTimeout != "cancel":
		return nil, fail(400, "INVALID", "approvalTimeout must be wait, recommended or cancel")
	case next.ReworkCap < 1 || next.ReworkCap > 10 || next.HumanWipCap < 1 || next.HumanWipCap > 10:
		return nil, fail(400, "INVALID", "reworkCap and humanWipCap must be 1 to 10")
	case next.Cleanup.RetainFailedDays != nil && *next.Cleanup.RetainFailedDays < 0:
		return nil, fail(400, "INVALID", "cleanup.retainFailedDays cannot be negative")
	case next.MergeApprover != "" && next.MergeApprover != "pm" && next.MergeApprover != "me":
		return nil, fail(400, "INVALID", "mergeApprover must be pm or me")
	case next.DailyBudget < 0:
		return nil, fail(400, "INVALID", "dailyBudget cannot be negative")
	case next.DecisionTimeoutHours < -1 || next.DecisionTimeoutHours > 72:
		return nil, fail(400, "INVALID", "decisionTimeoutHours must be -1 (never), 0 (default) or 1 to 72")
	case next.BotWipCap < 0 || next.BotWipCap > 10:
		return nil, fail(400, "INVALID", "botWipCap must be 0 to 10")
	case next.DevTimeoutMinutes < 0 || next.DevTimeoutMinutes > model.MaxDevTimeoutMinutes:
		return nil, fail(400, "INVALID", "devTimeoutMinutes must be 0 to %d", model.MaxDevTimeoutMinutes)
	}
	if len(next.RetroWindows) > 4 {
		return nil, fail(400, "INVALID", "retroWindows takes at most 4 ranges")
	}
	for _, r := range next.RetroWindows {
		if _, ok := model.ClockMinutes(r.Start); !ok {
			return nil, fail(400, "INVALID", "retroWindows start %q must be HH:MM", r.Start)
		}
		if _, ok := model.ClockMinutes(r.End); !ok {
			return nil, fail(400, "INVALID", "retroWindows end %q must be HH:MM", r.End)
		}
	}
	if next.DevSpaces == nil {
		next.DevSpaces = []string{}
	}
	if next.VerifySpaces == nil {
		next.VerifySpaces = []string{}
	}
	spacesChanged := !slices.Equal(next.DevSpaces, p.Settings.DevSpaces) ||
		!slices.Equal(next.VerifySpaces, p.Settings.VerifySpaces)
	recheck := next.MergeMode != p.Settings.MergeMode || spacesChanged
	topics := []string{TopicProjects}
	if spacesChanged {
		topics = append(topics, TopicSpaces, TopicBots)
	}
	err = s.write(topics, func(tx *sql.Tx) error {
		if _, err := tx.Exec("UPDATE projects SET settings=? WHERE id=?", encodeJSON(next), projectID); err != nil {
			return err
		}
		if spacesChanged {
			if err := syncProjectSpaceAssignments(tx, projectID, p.Settings, next); err != nil {
				return err
			}
		}
		// Which spaces work on it, or how it merges, may have changed: check access again.
		if recheck {
			if err := requestChecks(tx, projectID, "", s.now()); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Project(projectID)
}

func uniqueSpaces(a, b []string) []string {
	var out []string
	for _, list := range [][]string{a, b} {
		for _, id := range list {
			if id != "" && !slices.Contains(out, id) {
				out = append(out, id)
			}
		}
	}
	return out
}

// syncProjectSpaceAssignments keeps space_assignments aligned with a project's devSpaces/verifySpaces settings.
func syncProjectSpaceAssignments(tx *sql.Tx, projectID string, prev, next model.ProjectSettings) error {
	desired := uniqueSpaces(next.DevSpaces, next.VerifySpaces)
	previous := uniqueSpaces(prev.DevSpaces, prev.VerifySpaces)
	for _, spaceID := range desired {
		_, err := tx.Exec("INSERT OR IGNORE INTO space_assignments(project_id,space_id) VALUES(?,?)", projectID, spaceID)
		if err != nil && strings.Contains(err.Error(), "FOREIGN KEY") {
			return fail(404, "NOT_FOUND", "space %s not found", spaceID)
		}
		if err != nil {
			return err
		}
	}
	for _, spaceID := range previous {
		if slices.Contains(desired, spaceID) {
			continue
		}
		if _, err := tx.Exec("DELETE FROM space_assignments WHERE project_id=? AND space_id=?", projectID, spaceID); err != nil {
			return err
		}
	}
	if len(desired) > 0 {
		if _, err := tx.Exec(`UPDATE bots SET engine_space_id=? WHERE project_id=? AND engine_space_id IS NULL AND engine_key<>''`, desired[0], projectID); err != nil {
			return err
		}
	}
	return nil
}

// TaskAction applies a person's action to a task through the flow (design §3.3: "人工操作永远可用").
//
//	merge  — awaiting_merge → queue the merge (the only way to land code: it must have passed verification)
//	back   — send it back to the original bot with the person's note as the report
//	retry  — run the current step again (parked or stalled tasks)
//	skip   — advance past the current step, retaining a manual audit record
//	reopen — done → back to the queue for another round (the person wants it done again)
//	cancel — stop all its runs and cancel the task
//	approve — design prototypes (awaiting_approval)
//	skip_design — go to development without waiting for the prototype (see SkipDesign)
func (s *Store) TaskAction(id, action string) (*model.Task, error) {
	return s.TaskActionAs(id, action, "user")
}

// TaskActionAs is TaskAction done by someone: "user" (the person, on the board or in a card), "pm"
// (PM on their behalf) or "" (the flow carrying out a decision the person already answered in chat).
// The person's own actions show in the group as their own line; PM says what happens next.
func (s *Store) TaskActionAs(id, action, by string) (*model.Task, error) {
	return s.TaskActionWithReason(id, action, by, "")
}

func (s *Store) TaskActionWithReason(id, action, by, reason string) (*model.Task, error) {
	return s.taskAction(id, action, by, reason, by)
}

// TaskActionByUser keeps the chat author role while recording the account on the merge card.
func (s *Store) TaskActionByUser(id, action, reason, user string, acceptanceRun ...string) (*model.Task, error) {
	opt := actionOpt{}
	if len(acceptanceRun) > 0 {
		opt.acceptanceRun = acceptanceRun[0]
	}
	return s.taskAction(id, action, "user", reason, firstNonEmpty(user, "user"), opt)
}

// ApproveTaskByUser binds a plan approval to the version shown to the person.
func (s *Store) ApproveTaskByUser(id, user string, planVersion int) (*model.Task, error) {
	return s.taskAction(id, "approve", "user", "", firstNonEmpty(user, "user"), actionOpt{planVersion: &planVersion})
}

// actionOpt carries what a send-back with notes adds to the plain "back" action (see RejectTask).
type actionOpt struct {
	report        string   // replaces the generic send-back report the next round starts from
	images        []string // his images, claimed by the dispatch line
	extra         func(tx *sql.Tx, now int64, t *model.Task) error
	acceptanceRun string
	planVersion   *int
	handBack      string // PM's one-line reason for handing it back to the dev bot (HandBackToDev)
}

func (s *Store) taskAction(id, action, by, reason, actor string, opts ...actionOpt) (*model.Task, error) {
	var opt actionOpt
	if len(opts) > 0 {
		opt = opts[0]
	}
	if action == "approve" {
		// Plan approval creates the development batch in the approval transaction.
		var kind string
		if s.db.QueryRow("SELECT kind FROM tasks WHERE id=?", id).Scan(&kind) == nil && kind == "plan" {
			return s.approvePlan(id, opt.planVersion)
		}
	}
	reason = strings.TrimSpace(reason)
	if action == "cancel" && reason == "" {
		switch by {
		case "user":
			reason = "用户主动取消"
		case "pm":
			reason = "PM 代为取消"
		default:
			reason = "按决策结果取消"
		}
	}
	if action == "skip" {
		if by == "pm" {
			return s.skipTask(id, skipPM, skipPM)
		}
		return s.SkipStep(id, "")
	}
	if action == "skip_design" {
		return s.SkipDesign(id, "")
	}
	err := s.write([]string{TopicTasks, TopicMessages, TopicInbox, TopicBots}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, id)
		if err != nil {
			return err
		}
		if opt.acceptanceRun != "" && (action == "merge" || action == "back") {
			a := loadAcceptance(tx, id)
			if a == nil || a.RunID != opt.acceptanceRun || a.State != "passed" || a.Unverified != 0 || t.State != "awaiting_merge" {
				return fail(409, "ACCEPTANCE_CHANGED", "验收结果已更新，请查看当前任务")
			}
		}
		if t.Kind != "parent" && (t.State == "done" || t.State == "canceled") && !(action == "reopen" && t.State == "done") {
			return fail(409, "STATE", "%s is already finished", id)
		}
		need := func(states ...string) error {
			if !contains(states, t.State) {
				return fail(409, "STATE", "%s is %s; %s is not possible now", id, t.State, action)
			}
			return nil
		}
		now := s.now()
		p, err := projectTx(tx, t.ProjectID)
		if err != nil {
			return err
		}
		f := &flowTx{s: s, tx: tx, now: now, t: t, p: p}
		if t.Kind == "parent" {
			// A container never develops, verifies or merges; its sub-tasks are left as they are.
			return f.containerAction(action, by, reason)
		}
		cardUpdated, err := f.decideUnverifiedMerge(action, actor)
		if err != nil {
			return err
		}
		if by == "user" && !cardUpdated {
			if err := f.say("user", chatLine{Text: userActionText(t, action)}); err != nil {
				return err
			}
		}
		if t.State == "parked" {
			if err := f.resolveTaskReport(action); err != nil {
				return err
			}
		}
		switch action {
		case "merge":
			if err := need("awaiting_merge"); err != nil {
				return err
			}
			tx.Exec("UPDATE tasks SET state='integrating', updated=? WHERE id=?", now, id)
			if err := queueRun(tx, now, id, "integrate", "", 1); err != nil {
				return err
			}
			if cardUpdated {
				return nil
			}
			return f.say("pm", chatLine{Text: "行，" + id + " 排进合并了"})
		case "back":
			if err := need("verifying", "awaiting_merge", "parked"); err != nil {
				return err
			}
			if err := cancelActive(tx, now, id); err != nil {
				return err
			}
			closeDecisions(tx, id)
			endRepair(tx, id) // the person wants changes: it waits for their merge click again
			if by == "user" {
				if err := revokeTrust(tx, now, t, "打回"); err != nil {
					return err
				}
			}
			// PM handing it back after a failed verification: only what failed is judged again. Any other
			// send-back disputes a pass, so everything is (recheck.go).
			if acc := loadAcceptance(tx, id); opt.handBack != "" && acc != nil && acc.State == "failed" {
				if err := addFlags(tx, id, flagRecheck); err != nil {
					return err
				}
			} else if err := removeFlag(tx, id, flagRecheck); err != nil {
				return err
			}
			count := t.ReworkCount + 1
			report := firstNonEmpty(opt.report, "你看过之后打回了，请按验收标准重新检查并修改。")
			tx.Exec("UPDATE tasks SET state='ready', rework_count=?, last_report=?, parked_reason='', updated=? WHERE id=?", count, report, now, id)
			if opt.extra != nil {
				if err := opt.extra(tx, now, t); err != nil {
					return err
				}
			}
			if err := queueRun(tx, now, id, initialRunKind(t.Kind), t.BotID, 1); err != nil {
				return err
			}
			if cardUpdated {
				return nil
			}
			note := fmt.Sprintf("被你打回（第 %d 次），请重新检查", count)
			switch {
			case opt.handBack != "":
				note = fmt.Sprintf("PM 交回开发（第 %d 次）：%s", count, opt.handBack)
			case by == RejectByPM:
				note = fmt.Sprintf("PM 打回（第 %d 次），意见逐条见任务", count)
			case opt.report != "":
				note = fmt.Sprintf("被你打回（第 %d 次），意见逐条见任务", count)
			}
			msg, err := insertMessage(tx, now, "group:"+t.ProjectID, "pm", "dispatch", map[string]any{"to": t.BotID, "taskId": id, "title": t.Title, "note": note, "criteria": len(t.Criteria), "rework": true})
			if err != nil {
				return err
			}
			return claimImages(tx, msg.ConversationID, msg.ID, opt.images)
		case "pause":
			// Stop work on the task for now: it gives up its slot, its open questions are put away and it
			// no longer counts as waiting on the person. Resume picks it up where it was paused.
			if err := need("ready", "designing", "developing", "verifying", "parked", "awaiting_approval", "awaiting_merge"); err != nil {
				return err
			}
			if err := cancelActive(tx, now, id); err != nil {
				return err
			}
			closeDecisions(tx, id)
			tx.Exec("UPDATE tasks SET state='paused', paused_from=?, parked_reason='', updated=? WHERE id=?", t.State, now, id)
			return f.say("pm", chatLine{Text: "好，" + id + " 先暂停，把位置腾给别的任务"})
		case "resume":
			if err := need("paused"); err != nil {
				return err
			}
			var from string
			tx.QueryRow("SELECT paused_from FROM tasks WHERE id=?", id).Scan(&from)
			if from == "awaiting_approval" || from == "awaiting_merge" {
				// Nothing was running: it goes back to waiting for the person.
				tx.Exec("UPDATE tasks SET state=?, paused_from='', updated=? WHERE id=?", from, now, id)
				return f.say("pm", chatLine{Text: id + " 先放回" + map[string]string{"awaiting_approval": "原型待确认", "awaiting_merge": "待合并"}[from] + "了，等你处理"})
			}
			tx.Exec("UPDATE tasks SET paused_from='' WHERE id=?", id)
			if err := requeueStep(tx, now, t); err != nil {
				return err
			}
			return f.say("pm", chatLine{Text: "好，" + id + " 我接着安排，轮到时从停下的地方继续"})
		case "retry":
			if err := need("ready", "designing", "developing", "verifying", "integrating", "parked"); err != nil {
				return err
			}
			var running int
			tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND state='running'", id).Scan(&running)
			if running > 0 {
				return fail(409, "STATE", "%s already has a run going", id)
			}
			if ok, err := adoptAsContainer(tx, now, id); err != nil || ok {
				if err != nil {
					return err
				}
				// Its work is in its sub-tasks: another dev run would change nothing again.
				return f.say("pm", adoptLine(id))
			}
			if t.State == "parked" {
				tx.Exec("UPDATE tasks SET conflict_count=0 WHERE id=?", id) // another full round of conflict repairs
				if t.Kind == "plan" {
					if _, err := tx.Exec("DELETE FROM plan_repairs WHERE task_id=?", id); err != nil {
						return err
					}
				}
			}
			if err := requeueStep(tx, now, t); err != nil {
				return err
			}
			return f.say("pm", chatLine{Text: "好，" + id + " 我再安排一次，轮到时让 " + at(tx, t.BotID, "合适的 bot") + " 接着做", Mentions: []string{t.BotID}})
		case "reopen":
			// A finished task the person wants done again: it goes back to the queue for another round of
			// the same flow (develop, verify, merge) with the person's request as the report.
			if err := need("done"); err != nil {
				return err
			}
			closeDecisions(tx, id)
			endRepair(tx, id)
			if err := revokeTrust(tx, now, t, "重新打开"); err != nil {
				return err
			}
			if err := removeFlag(tx, id, flagRecheck); err != nil {
				return err
			}
			report := "你重新打开了这个任务，请按验收标准重新检查并修改。"
			tx.Exec("UPDATE tasks SET state='ready', last_report=?, parked_reason='', updated=? WHERE id=?", report, now, id)
			if err := queueRun(tx, now, id, initialRunKind(t.Kind), t.BotID, 1); err != nil {
				return err
			}
			return f.say("pm", chatLine{Text: "好，" + id + " 重新打开了，轮到时让 " + at(tx, t.BotID, "合适的 bot") + " 再做一轮", Mentions: []string{t.BotID}})
		case "cancel":
			if err := cancelActive(tx, now, id); err != nil {
				return err
			}
			closeDecisions(tx, id)
			endRepair(tx, id)
			if _, err := tx.Exec("UPDATE tasks SET state='canceled', parked_reason=?, updated=? WHERE id=?", reason, now, id); err != nil {
				return err
			}
			return f.say("pm", chatLine{Text: "好，" + id + " 取消了"})
		case "approve":
			if err := need("awaiting_approval"); err != nil {
				return err
			}
			return f.approvePrototype()
		}
		return fail(400, "INVALID", "unknown action %s", action)
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

func hasActive(tx *sql.Tx, taskID string) bool {
	var n int
	tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND state IN ('queued','running')", taskID).Scan(&n)
	return n > 0
}

// cancelActive releases the slot immediately. The space stops the run on its next report or hello.
func cancelActive(tx *sql.Tx, now int64, taskID string) error {
	if _, err := tx.Exec("UPDATE runs SET state='canceled', cancel=1, ended=?, summary='已取消' WHERE task_id=? AND state IN ('queued','running','suspended')", now, taskID); err != nil {
		return err
	}
	if err := stopAcceptanceProgress(tx, now, taskID, ""); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE bots SET status='idle', activity='', current_task_id='' WHERE current_task_id=?", taskID)
	return err
}

// requeueStep repeats the last compatible step, or starts the task's first step if there is none.
func requeueStep(tx *sql.Tx, now int64, t *model.Task) error {
	id := t.ID
	if _, err := tx.Exec("UPDATE runs SET state='canceled', ended=?, summary='已重新排队' WHERE task_id=? AND state IN ('queued','suspended')", now, id); err != nil {
		return err
	}
	kind, bot := initialRunKind(t.Kind), t.BotID
	if t.Kind != "design" {
		var lastKind, lastBot string
		err := tx.QueryRow(`SELECT kind, bot_id FROM runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1`, id).Scan(&lastKind, &lastBot)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if runTaskStates[lastKind] != "" && !(hasFlag(t, flagTriage) && triageKind(t) == "") {
			// A task PM triages is retried from development: PM's note is for the dev bot (triage.go).
			kind, bot = lastKind, lastBot
		}
		if kind == "integrate" {
			var needsVerify bool
			if err := tx.QueryRow(`SELECT rowid<=`+criteriaRunCutoff+` FROM runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1`, id).Scan(&needsVerify); err != nil {
				return err
			}
			if needsVerify {
				f := flowTx{tx: tx, now: now, t: t}
				if _, err := tx.Exec("UPDATE tasks SET state='verifying', parked_reason='', updated=? WHERE id=?", now, id); err != nil {
					return err
				}
				closeDecisions(tx, id)
				_, err := f.queueVerify()
				return err
			}
		}
		if (kind == "verify" || kind == "integrate") && lastRunFoundNoBranch(tx, id) {
			// Nothing was ever pushed: rerunning verify or integrate fails the same way again.
			kind, bot = "dev", t.BotID
		}
	}
	state := runTaskStates[kind]
	if kind == "dev" || kind == "investigate" {
		state = "ready"
	}
	if _, err := tx.Exec("UPDATE tasks SET state=?, parked_reason='', updated=? WHERE id=?", state, now, id); err != nil {
		return err
	}
	closeDecisions(tx, id)
	return queueRun(tx, now, id, kind, bot, 1)
}

func closeDecisions(tx *sql.Tx, taskID string) {
	tx.Exec("UPDATE decisions SET state='answered', choice='superseded' WHERE task_id=? AND state='open' AND report_key=''", taskID)
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func setPrototypeState(tx *sql.Tx, taskID, prototypeID, state string) error {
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
		if body["taskId"] == taskID && (prototypeID == "" || body["prototypeId"] == prototypeID) {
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
	d, _, err := s.DecideWithReply(id, optionID)
	return d, err
}

// DecideWithReply commits the PM answer and card state together. Only the winning
// request gets a message to hand to PM after commit. Flow decisions have no reply.
func (s *Store) DecideWithReply(id, optionID string) (*model.Decision, *model.Message, error) {
	return s.DecideWithReplyAs(id, optionID, "")
}

func (s *Store) DecideWithReplyAs(id, optionID, user string) (*model.Decision, *model.Message, error) {
	var reply *model.Message
	var d model.Decision
	var opts string
	err := s.db.QueryRow("SELECT id,project_id,task_id,question,options,state,kind FROM decisions WHERE id=?", id).Scan(&d.ID, &d.ProjectID, &d.TaskID, &d.Question, &opts, &d.State, &d.Kind)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, notFound("decision", id)
	}
	if err != nil {
		return nil, nil, err
	}
	decodeJSON(opts, &d.Options)
	investigationProposal := d.Kind == decisionInvestigationProposal
	skip := optionID == "skip" && !investigationProposal && d.Kind != "pm" && d.TaskID != ""
	if skip && d.State != "open" {
		return nil, nil, fail(409, "SKIP", "这张卡片已处理，请刷新任务详情查看进度")
	}
	if d.State != "open" {
		return s.replayPMDraftDecision(d, optionID)
	}
	var chosen *model.Option
	for i := range d.Options {
		if d.Options[i].ID == optionID {
			chosen = &d.Options[i]
		}
	}
	if chosen == nil {
		if skip {
			return nil, nil, fail(409, "SKIP", "这张卡片不能跳过当前步骤，请刷新任务详情后再试")
		}
		return nil, nil, fail(400, "INVALID", "decision %s has no option %s", id, optionID)
	}
	var proposalTask *preparedTask
	if investigationProposal && optionID == investigationProposalCreate {
		proposalTask, err = s.prepareProposalTask(d)
		if err != nil {
			return nil, nil, err
		}
	}
	err = s.write([]string{TopicMessages, TopicInbox, TopicTasks, TopicBots}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE decisions SET choice=?, state='answered' WHERE id=? AND state='open'", optionID, id)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil {
			return err
		} else if n == 0 {
			if skip {
				return fail(409, "SKIP", "这张卡片已处理，请刷新任务详情查看进度")
			}
			return fail(409, "STATE", "decision %s is already answered", id)
		}
		if d.Kind == "hotfix" && optionID == "retry" {
			if _, err := tx.Exec("UPDATE projects SET hotfix_main='', hotfix_decision='' WHERE id=? AND hotfix_decision=?", d.ProjectID, id); err != nil {
				return err
			}
		}
		var isDraft bool
		if d.Kind == "pm" {
			var draftCount int
			if err := tx.QueryRow(`SELECT COUNT(1) FROM messages
				WHERE conversation_id IN (?,?) AND author='pm'
				AND json_extract(body,'$.decisionId')=?
				AND (json_extract(body,'$.draftState') IS NOT NULL OR json_extract(body,'$.draftId') IS NOT NULL)`,
				"pm:"+d.ProjectID, "group:"+d.ProjectID, d.ID).Scan(&draftCount); err != nil {
				return err
			}
			isDraft = draftCount > 0
			pmText := "我选「" + chosen.Label + "」"
			if isDraft {
				pmText = chosen.Label
			}
			body := map[string]any{"text": pmText, "decisionId": d.ID, "optionId": optionID}
			if user == DecisionTimeoutUser {
				// He did not answer in time: the recommendation is taken, and PM is told so it says it was
				// not his choice and how to undo it.
				body["text"] = fmt.Sprintf("（%s 等了 %d 小时没人回复，系统按推荐选了「%s」。执行后告诉他这是超时自动选的，说清做了什么、怎么撤回。）", d.ID, decisionTimeout(tx, d.ProjectID), chosen.Label)
				body["auto"] = true
			}
			m, err := insertMessage(tx, s.now(), "pm:"+d.ProjectID, "user", "text", body)
			if err != nil {
				return err
			}
			reply = &m
			if err := answerPMCard(tx, &d, *chosen, m.At, isDraft); err != nil {
				return err
			}
		} else {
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
		}
		if skip {
			d.StepSkip, err = s.skipStep(tx, d.TaskID, user, skipCard)
			return err
		}
		if isDraft {
			// Draft cards already show the chosen option and created tasks inline; skip echoing a redundant user bubble.
			return nil
		}
		// The person's own answer, in their words; the question is folded under it.
		text := "就按「" + chosen.Label + "」来"
		if d.TaskID != "" {
			text = d.TaskID + " " + text
		}
		if err := say(tx, s.now(), d.ProjectID, "user", chatLine{Text: text, Detail: d.Question, TaskID: d.TaskID}); err != nil {
			return err
		}
		if proposalTask != nil {
			return s.createFromProposal(tx, d, proposalTask)
		}
		return nil
	})
	if err != nil {
		var conflict *Error
		if d.Kind == "pm" && optionID == "build" && errors.As(err, &conflict) && conflict.Code == "STATE" {
			return s.replayPMDraftDecision(d, optionID)
		}
		return nil, nil, err
	}
	d.Choice, d.State = optionID, "answered"
	if proposalTask != nil {
		s.signalQueueChange()
	}
	if skip || investigationProposal {
		return &d, nil, nil
	}
	if err := s.applyDecision(d); err != nil {
		return nil, nil, err
	}
	return &d, reply, nil
}

// applyDecision carries out the person's choice on a flow decision.
func (s *Store) applyDecision(d model.Decision) error {
	kind := d.Kind
	if kind == decisionOrch || kind == decisionStandIn {
		return s.applyOrchestration(d, kind)
	}
	if kind == decisionSiteAudit {
		return s.applySiteAudit(d)
	}
	if kind == decisionTrust {
		return s.applyTrust(d)
	}
	if kind == "" || kind == "pm" || d.TaskID == "" {
		return nil // demo decisions and PM's own questions only record the choice; PM reads it from the chat
	}
	switch d.Choice {
	case "cancel":
		_, err := s.TaskActionAs(d.TaskID, "cancel", "")
		return err
	case "to_dev":
		// The stop is the task's own code (a merge check it fails): its dev bot fixes it, then it is verified
		// and merged again.
		t, err := s.Task(d.TaskID)
		if err != nil {
			return err
		}
		_, err = s.HandBackToDev(d.TaskID, "合并前的检查没过，按下面的报错改好："+firstNonEmpty(t.ParkedReason, "见上一次的情况"))
		return err
	case "retry":
		_, err := s.TaskActionAs(d.TaskID, "retry", "")
		return err
	case "more":
		if err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
			_, err := tx.Exec("UPDATE tasks SET extra_runs=extra_runs+3 WHERE id=?", d.TaskID)
			return err
		}); err != nil {
			return err
		}
		_, err := s.TaskActionAs(d.TaskID, "retry", "")
		return err
	case "continue":
		return s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
			now := s.now()
			t, err := taskTx(tx, d.TaskID)
			if err != nil {
				return err
			}
			if t.State != "parked" {
				return nil
			}
			p, err := projectTx(tx, t.ProjectID)
			if err != nil {
				return err
			}
			f := flowTx{tx: tx, t: t, now: now}
			if err := f.resolveTaskReport("continue"); err != nil {
				return err
			}
			// Two more tries before the cap is reached again.
			recordCalibration(tx, now, t.ID, "continue_after_fail")
			count := max(0, p.Settings.ReworkCap-3)
			tx.Exec("UPDATE tasks SET state='ready', rework_count=?, parked_reason='', updated=? WHERE id=?", count, now, t.ID)
			if err := queueRun(tx, now, t.ID, initialRunKind(t.Kind), t.BotID, 1); err != nil {
				return err
			}
			_, err = insertMessage(tx, now, "group:"+t.ProjectID, "pm", "dispatch", map[string]any{"to": t.BotID, "taskId": t.ID, "title": t.Title, "note": "你决定再给 2 次机会，带着上次的失败报告继续修", "criteria": len(t.Criteria), "rework": true})
			return err
		})
	}
	return nil
}

// DismissInbox moves quota reminders to waiting and hides other informational items.
func (s *Store) DismissInbox(key string) error {
	kind, _, _ := strings.Cut(key, ":")
	if kind != "quota" && kind != "space" && kind != "debt" && kind != "budget" {
		return fail(400, "INVALID", "%s items go away when their task or decision is handled", kind)
	}
	return s.write([]string{TopicInbox}, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT OR REPLACE INTO inbox_dismissed(item_key, at) VALUES(?,?)", key, s.now())
		return err
	})
}

// MarkInboxRead marks inbox items read (「全部标为已读」); with no keys, every item now in the inbox.
// Items stay in the inbox until they are handled.
func (s *Store) MarkInboxRead(keys []string) error {
	if len(keys) == 0 {
		items, err := s.Inbox()
		if err != nil {
			return err
		}
		for _, it := range items {
			keys = append(keys, it.ID)
		}
	}
	return s.write([]string{TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		for _, key := range keys {
			if key == "" {
				continue
			}
			if _, err := tx.Exec("INSERT OR REPLACE INTO inbox_reads(item_key, at) VALUES(?,?)", key, now); err != nil {
				return err
			}
		}
		return nil
	})
}

// inboxReads is the set of inbox item keys marked read.
func (s DBReader) inboxReads() (map[string]bool, error) {
	rows, err := s.query("SELECT item_key FROM inbox_reads")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	read := map[string]bool{}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		read[k] = true
	}
	return read, rows.Err()
}

// lastRunFoundNoBranch: the task's latest run stopped because the task branch is not on the origin.
// Older spaces did not report NoBranch, so their message counts too.
func lastRunFoundNoBranch(tx *sql.Tx, taskID string) bool {
	var result, summary string
	if tx.QueryRow("SELECT COALESCE(result,''), COALESCE(summary,'') FROM runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1", taskID).Scan(&result, &summary) != nil {
		return false
	}
	var r RunResult
	if json.Unmarshal([]byte(result), &r) == nil && (r.NoBranch || r.NoCommits) {
		return true
	}
	return strings.Contains(summary, "开发还没推送过")
}

// userActionText is how the person says an action they took on a task (rule web-copy-chat-speaker-voice).
func userActionText(t *model.Task, action string) string {
	switch action {
	case "merge":
		return t.ID + " 合并吧"
	case "back":
		return t.ID + " 打回去再改改"
	case "pause":
		return t.ID + " 先暂停一下"
	case "resume":
		return t.ID + " 继续做吧"
	case "retry":
		return t.ID + " 任务重试吧"
	case "reopen":
		return t.ID + " 重新打开再做一轮"
	case "cancel":
		return t.ID + " 不做了，取消吧"
	case "approve":
		return t.ID + " 我看过了，通过"
	}
	return t.ID + " " + action
}
