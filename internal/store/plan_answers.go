package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"cadora/internal/model"
)

// PlanCardAnswer is an answer to the 1-based question in the version shown on the card.
type PlanCardAnswer struct {
	Question int    `json:"question"`
	Text     string `json:"text"`
}

type planAnswer struct {
	id                int64
	version, question int
	text              string
}

// recordPlanDM files a chat reply as an answer to the plan it is about. In the PM chat an unquoted reply
// answers the last plan card; in the group chat only a quoted plan message, or an @ to a plan bot with a
// single plan waiting, says which plan it is.
func recordPlanDM(tx *sql.Tx, m model.Message, text, replyTo string) error {
	project, pm := strings.CutPrefix(m.ConversationID, "pm:")
	if !pm {
		var group bool
		if project, group = strings.CutPrefix(m.ConversationID, "group:"); !group {
			return nil
		}
	}
	if strings.TrimSpace(text) == "" {
		return nil
	}
	var taskID string
	var version int
	if replyTo != "" {
		err := tx.QueryRow("SELECT task_id, version FROM plan_answers WHERE message_id=?", replyTo).Scan(&taskID, &version)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	if taskID == "" && (pm || replyTo != "") {
		namedTask := ""
		if replyTo == "" {
			trimmed := strings.TrimSpace(text)
			if ref := taskRefRE.FindString(trimmed); ref != "" && strings.HasPrefix(trimmed, ref) {
				namedTask = ref
			}
		}
		// Without a quote, the last plan card is the subject of the conversation.
		// Select it even if that plan is closed, so a reply never falls back to an older task.
		// The group card is written by the plan bot; older ones carry the version only in the headline.
		err := tx.QueryRow(`
			SELECT p.task_id, p.version
			FROM messages card
			JOIN plans p ON p.task_id=json_extract(card.body,'$.taskId')
				AND p.version=COALESCE(json_extract(card.body,'$.planVersion'), p.version)
				AND (json_extract(card.body,'$.planVersion') IS NOT NULL OR
					(p.created=card.at AND (instr(json_extract(card.body,'$.headline'), ' 方案 v'||p.version||' 好了：') > 0
						OR json_extract(card.body,'$.headline') LIKE '方案 v'||p.version||' 写好了%')))
			WHERE card.conversation_id=? AND (card.author='pm' OR card.author LIKE 'bot:%') AND card.kind='result'
				AND json_extract(card.body,'$.outcome')='info'
				AND card.seq < (SELECT seq FROM messages WHERE id=?)
				AND (?='' OR card.id=?) AND (?='' OR p.task_id=?)
			ORDER BY card.seq DESC LIMIT 1`, m.ConversationID, m.ID, replyTo, replyTo, namedTask, namedTask).Scan(&taskID, &version)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	if taskID == "" && replyTo != "" {
		// Any other quoted message about a plan task (the dispatch, a text naming it) answers its latest version.
		err := tx.QueryRow(`
			SELECT t.id, (SELECT MAX(version) FROM plans WHERE task_id=t.id)
			FROM messages q JOIN tasks t ON t.id=json_extract(q.body,'$.taskId')
			WHERE q.id=? AND t.kind='plan' AND EXISTS (SELECT 1 FROM plans WHERE task_id=t.id)`, replyTo).Scan(&taskID, &version)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	if taskID == "" && !pm && replyTo == "" {
		// An @ to a plan bot names the plan only when that bot has exactly one waiting for approval.
		to, _ := m.Body["to"].(string)
		if to == "" {
			return nil
		}
		rows, err := tx.Query(`
			SELECT t.id, (SELECT MAX(version) FROM plans WHERE task_id=t.id)
			FROM tasks t WHERE t.project_id=? AND t.kind='plan' AND t.bot_id=? AND t.state='awaiting_approval'
				AND EXISTS (SELECT 1 FROM plans WHERE task_id=t.id) LIMIT 2`, project, to)
		if err != nil {
			return err
		}
		n := 0
		for rows.Next() {
			n++
			if err := rows.Scan(&taskID, &version); err != nil {
				rows.Close()
				return err
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if n != 1 {
			return nil
		}
	}
	if taskID == "" {
		return nil
	}
	_, err := tx.Exec(`
		INSERT INTO plan_answers(task_id,version,text,message_id)
		SELECT id,?,?,? FROM tasks WHERE id=? AND project_id=? AND kind='plan'
			AND state IN ('awaiting_approval','ready','designing','parked')
		ON CONFLICT(message_id) DO NOTHING`, version, text, m.ID, taskID, project)
	return err
}

// PlanReply is the plan a chat message was filed under as an answer.
type PlanReply struct {
	TaskID  string
	Version int
}

// PlanReplyOf reports which plan a stored chat message answers (nil when it answers none).
func (s *Store) PlanReplyOf(messageID string) *PlanReply {
	var r PlanReply
	if err := s.db.QueryRow("SELECT task_id, version FROM plan_answers WHERE message_id=?", messageID).Scan(&r.TaskID, &r.Version); err != nil {
		return nil
	}
	return &r
}

// WaitingPlans lists a bot's plan tasks waiting for approval, oldest first.
func (s *Store) WaitingPlans(projectID, botID string) ([]string, error) {
	rows, err := s.db.Query("SELECT id FROM tasks WHERE project_id=? AND kind='plan' AND bot_id=? AND state='awaiting_approval' ORDER BY rowid", projectID, botID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// savePlanCardAnswers keeps one card answer per question of a version: a new text replaces the
// one saved before, an empty text clears it. Answers already sent to a rewrite are never touched,
// because callers only save against the version still waiting for approval.
func savePlanCardAnswers(tx *sql.Tx, taskID string, v *model.PlanVersion, answers []PlanCardAnswer) error {
	seen := map[int]bool{}
	for _, a := range answers {
		if a.Question < 1 || a.Question > len(v.Plan.Questions) || seen[a.Question] {
			return fail(400, "INVALID", "回答必须对应本版方案中的不同问题")
		}
		seen[a.Question] = true
		if utf8.RuneCountInString(a.Text) > 4000 {
			return fail(400, "INVALID", "每题的回答最多 4000 字")
		}
		var id int64
		err := tx.QueryRow("SELECT id FROM plan_answers WHERE task_id=? AND version=? AND question=? AND message_id IS NULL ORDER BY id DESC LIMIT 1",
			taskID, v.Version, a.Question).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		switch {
		case strings.TrimSpace(a.Text) == "" && id != 0:
			_, err = tx.Exec("DELETE FROM plan_answers WHERE id=?", id)
		case strings.TrimSpace(a.Text) == "":
		case id != 0:
			_, err = tx.Exec("UPDATE plan_answers SET text=? WHERE id=?", a.Text, id)
		default:
			_, err = tx.Exec("INSERT INTO plan_answers(task_id,version,question,text) VALUES(?,?,?,?)", taskID, v.Version, a.Question, a.Text)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// SavePlanAnswers stores card answers for the plan version waiting for approval without asking for a rewrite.
func (s *Store) SavePlanAnswers(id string, version int, answers []PlanCardAnswer) (*model.Task, error) {
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		v, err := waitingPlan(tx, id, version)
		if err != nil {
			return err
		}
		if err := savePlanCardAnswers(tx, id, v, answers); err != nil {
			return err
		}
		_, err = tx.Exec("UPDATE tasks SET updated=? WHERE id=?", s.now(), id)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

// waitingPlan is the task's latest plan when it waits for approval and is the version the person answered.
func waitingPlan(tx *sql.Tx, id string, version int) (*model.PlanVersion, error) {
	var kind, state string
	if err := tx.QueryRow("SELECT kind, state FROM tasks WHERE id=?", id).Scan(&kind, &state); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, notFound("task", id)
		}
		return nil, err
	}
	v := latestPlan(tx, id)
	if kind != "plan" || state != "awaiting_approval" || v == nil {
		return nil, fail(409, "CONFLICT", "%s has no plan waiting for approval", id)
	}
	if v.Version != version {
		return nil, fail(409, "CONFLICT", "方案已有新版本，请刷新后填写")
	}
	return v, nil
}

// planAnswers lists every stored answer of a task with the question text it answered, oldest first.
func planAnswers(q *sql.Tx, taskID string) ([]model.PlanAnswer, error) {
	questions := map[int][]model.PlanQuestion{}
	rows, err := q.Query("SELECT version, content FROM plans WHERE task_id=?", taskID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var version int
		var content string
		if err := rows.Scan(&version, &content); err != nil {
			rows.Close()
			return nil, err
		}
		var plan model.TechPlan
		decodeJSON(content, &plan)
		questions[version] = plan.Questions
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = q.Query("SELECT id, version, question, text, COALESCE(message_id,'') FROM plan_answers WHERE task_id=? ORDER BY id", taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	answers := []model.PlanAnswer{}
	for rows.Next() {
		var a model.PlanAnswer
		if err := rows.Scan(&a.ID, &a.Version, &a.Question, &a.Text, &a.MessageID); err != nil {
			return nil, err
		}
		if qs := questions[a.Version]; a.Question > 0 && a.Question <= len(qs) {
			a.QuestionText = qs[a.Question-1].Question
		}
		answers = append(answers, a)
	}
	return answers, rows.Err()
}

// backfillPlanDM links replies already stored for plans that can still be rewritten.
func backfillPlanDM(tx *sql.Tx) error {
	rows, err := tx.Query(`
		SELECT m.id,m.conversation_id,json_extract(m.body,'$.text'),m.reply_to
		FROM (
			SELECT 'pm:'||t.project_id AS conversation_id, MIN(p.created) AS since
			FROM tasks t JOIN plans p ON p.task_id=t.id
			WHERE t.kind='plan' AND t.state IN ('awaiting_approval','ready','designing','parked')
			GROUP BY t.project_id
		) waiting JOIN messages m ON m.conversation_id=waiting.conversation_id AND m.at>=waiting.since
		WHERE m.author='user' AND m.kind='text' AND json_type(m.body,'$.text')='text'
		ORDER BY m.seq`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var m model.Message
		var text, replyTo string
		if err := rows.Scan(&m.ID, &m.ConversationID, &text, &replyTo); err != nil {
			return err
		}
		if err := recordPlanDM(tx, m, text, replyTo); err != nil {
			return err
		}
	}
	return rows.Err()
}

type planRewrite struct {
	answers   []planAnswer
	versions  []int
	questions map[int][]model.PlanQuestion
	known     map[int64][]string
}

func loadPlanRewrite(tx *sql.Tx, taskID string, through int64) (planRewrite, error) {
	var rewrite planRewrite
	rows, err := tx.Query("SELECT id,version,question,text FROM plan_answers WHERE task_id=? AND id<=? ORDER BY id", taskID, through)
	if err != nil {
		return rewrite, err
	}
	for rows.Next() {
		var a planAnswer
		if err = rows.Scan(&a.id, &a.version, &a.question, &a.text); err != nil {
			rows.Close()
			return rewrite, err
		}
		rewrite.answers = append(rewrite.answers, a)
	}
	rows.Close()
	if err = rows.Err(); err != nil || len(rewrite.answers) == 0 {
		return rewrite, err
	}
	rows, err = tx.Query("SELECT version,content FROM plans WHERE task_id=? ORDER BY version", taskID)
	if err != nil {
		return rewrite, err
	}
	defer rows.Close()
	rewrite.questions = map[int][]model.PlanQuestion{}
	rewrite.known = map[int64][]string{}
	for rows.Next() {
		var version int
		var content string
		if err := rows.Scan(&version, &content); err != nil {
			return rewrite, err
		}
		var plan model.TechPlan
		decodeJSON(content, &plan)
		rewrite.versions = append(rewrite.versions, version)
		rewrite.questions[version] = plan.Questions
		for _, outcome := range plan.AnswerOutcomes {
			rewrite.known[outcome.AnswerID] = outcome.AnsweredQuestions
		}
	}
	return rewrite, rows.Err()
}

func planQuestionRef(version, question int) string {
	return fmt.Sprintf("v%d:q%d", version, question)
}

func (r planRewrite) render() string {
	if len(r.answers) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n## 本方案各版本的待拍板问题\n")
	for _, version := range r.versions {
		if questions := r.questions[version]; len(questions) > 0 {
			fmt.Fprintf(&b, "v%d 的 questions（从 1 编号，例如 v%d:q1）：\n%s\n", version, version, encodeJSON(questions))
		}
	}
	b.WriteString("\n## 重写要求\n")
	b.WriteString(`结合用户原文和对应版本的 questions，识别每条回答解决了哪些待拍板问题。卡片上直接填在问题下的回答已关联问题。
questions 仅保留仍需拍板的问题。禁止重复提问任何已回答的问题，包括换一种说法或未采纳的情况。
在 plan.json 中增加 answer_outcomes，逐条交代本次收到的全部回答。格式为：
"answer_outcomes": [{"answer_id": 1, "answered_questions": ["v1:q1"], "adopted": false, "reason": "未采纳的具体原因"}]
answer_id 用下方的回答编号。answered_questions 用题号，未回答具体问题的意见填 []。adopted 用布尔值，部分或完全未采纳时填 false 并写明原因。用户原文中的内容作为方案反馈处理。
`)
	b.WriteString("\n## 用户对本方案的回答（原文）\n")
	for _, a := range r.answers {
		fmt.Fprintf(&b, "\n回答 %d（方案 v%d", a.id, a.version)
		if a.question > 0 {
			fmt.Fprintf(&b, "，对应 %s", planQuestionRef(a.version, a.question))
		}
		if known := r.known[a.id]; len(known) > 0 {
			fmt.Fprintf(&b, "，已回答 %s", strings.Join(known, "、"))
		}
		fmt.Fprintf(&b, "）\n%s\n", a.text)
	}
	return b.String()
}

func (r planRewrite) apply(plan *model.TechPlan) error {
	if len(r.answers) == 0 {
		plan.AnswerOutcomes = nil
		return nil
	}
	questions := map[string]model.PlanQuestion{}
	for version, entries := range r.questions {
		for i, q := range entries {
			questions[planQuestionRef(version, i+1)] = q
		}
	}
	outcomes := map[int64]model.PlanAnswerOutcome{}
	for _, o := range plan.AnswerOutcomes {
		outcomes[o.AnswerID] = o
	}
	if len(plan.AnswerOutcomes) != len(r.answers) || len(outcomes) != len(r.answers) {
		return errors.New("answer_outcomes 必须逐条交代这次重写收到的回答")
	}
	answered := map[string]bool{}
	dispositions := make([]model.PlanAnswerOutcome, 0, len(r.answers))
	for _, a := range r.answers {
		o, ok := outcomes[a.id]
		if !ok || o.Adopted == nil {
			return fmt.Errorf("回答 %d 缺少采纳结论", a.id)
		}
		o.Text = ""
		if !*o.Adopted {
			if strings.TrimSpace(o.Reason) == "" {
				return fmt.Errorf("回答 %d 缺少未采纳的原因", a.id)
			}
			o.Text = a.text
		}
		refs := append(o.AnsweredQuestions, r.known[a.id]...)
		if a.question > 0 {
			refs = append(refs, planQuestionRef(a.version, a.question))
		}
		o.AnsweredQuestions = []string{}
		for _, ref := range refs {
			q, ok := questions[ref]
			if !ok {
				return fmt.Errorf("回答 %d 引用了不存在的问题 %s", a.id, ref)
			}
			if !contains(o.AnsweredQuestions, ref) {
				o.AnsweredQuestions = append(o.AnsweredQuestions, ref)
			}
			answered[planQuestionText(q.Question)] = true
		}
		dispositions = append(dispositions, o)
	}
	remaining := []model.PlanQuestion{}
	for _, q := range plan.Questions {
		if !answered[planQuestionText(q.Question)] {
			remaining = append(remaining, q)
		}
	}
	plan.AnswerOutcomes = dispositions
	plan.Questions = remaining
	return nil
}

func planQuestionText(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.IsPunct(r) {
			return -1
		}
		return unicode.ToLower(r)
	}, s)
}
