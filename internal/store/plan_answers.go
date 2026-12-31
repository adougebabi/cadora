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
	chat              bool // a chat reply; question 0 without it is a change request sent with the rewrite
}

// recordPlanDM files a chat reply as an answer to the plan it is about. In the PM chat an unquoted reply
// answers the last plan card; in the group chat only a quoted plan message, or an @ to a plan bot with a
// single plan waiting, says which plan it is.
func recordPlanDM(tx *sql.Tx, m model.Message, text, replyTo string) (bool, error) {
	project, pm := strings.CutPrefix(m.ConversationID, "pm:")
	if !pm {
		var group bool
		if project, group = strings.CutPrefix(m.ConversationID, "group:"); !group {
			return false, nil
		}
	}
	if strings.TrimSpace(text) == "" {
		return false, nil
	}
	var taskID string
	var version int
	if replyTo != "" {
		err := tx.QueryRow("SELECT task_id, version FROM plan_answers WHERE message_id=?", replyTo).Scan(&taskID, &version)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return false, err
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
			return false, err
		}
	}
	if taskID == "" && replyTo != "" {
		// Any other quoted message about a plan task (the dispatch, a text naming it) answers its latest version.
		err := tx.QueryRow(`
			SELECT t.id, (SELECT MAX(version) FROM plans WHERE task_id=t.id)
			FROM messages q JOIN tasks t ON t.id=json_extract(q.body,'$.taskId')
			WHERE q.id=? AND t.kind='plan' AND EXISTS (SELECT 1 FROM plans WHERE task_id=t.id)`, replyTo).Scan(&taskID, &version)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return false, err
		}
	}
	if taskID == "" && !pm && replyTo == "" {
		// An @ to a plan bot names the plan only when that bot has exactly one waiting for approval.
		to, _ := m.Body["to"].(string)
		if to == "" {
			return false, nil
		}
		rows, err := tx.Query(`
			SELECT t.id, (SELECT MAX(version) FROM plans WHERE task_id=t.id)
			FROM tasks t WHERE t.project_id=? AND t.kind='plan' AND t.bot_id=? AND t.state='awaiting_approval'
				AND EXISTS (SELECT 1 FROM plans WHERE task_id=t.id) LIMIT 2`, project, to)
		if err != nil {
			return false, err
		}
		n := 0
		for rows.Next() {
			n++
			if err := rows.Scan(&taskID, &version); err != nil {
				rows.Close()
				return false, err
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return false, err
		}
		if n != 1 {
			return false, nil
		}
	}
	if taskID == "" {
		return false, nil
	}
	result, err := tx.Exec(`
		INSERT INTO plan_answers(task_id,version,text,message_id)
		SELECT id,?,?,? FROM tasks WHERE id=? AND project_id=? AND kind='plan'
			AND state IN ('awaiting_approval','ready','designing','parked')
		ON CONFLICT(message_id) DO NOTHING`, version, text, m.ID, taskID, project)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n > 0, err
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
			err = nil // left blank and never answered: nothing to clear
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

// planSubmissionRepeated reports whether a submission says nothing new about the version already handed
// to the plan bot: the same change request, and every card answer as it is stored.
func planSubmissionRepeated(tx *sql.Tx, id string, version int, feedback string, answers []PlanCardAnswer) (bool, error) {
	var state string
	if err := tx.QueryRow("SELECT state FROM tasks WHERE id=? AND kind='plan'", id).Scan(&state); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, err
	}
	v := latestPlan(tx, id)
	if v == nil || v.Version != version || state != "ready" && state != "designing" {
		return false, nil
	}
	if strings.TrimSpace(feedback) == "" {
		feedback = ""
	}
	if feedback != v.Feedback {
		return false, nil
	}
	stored, err := planAnswers(tx, id)
	if err != nil {
		return false, err
	}
	saved := map[int]string{}
	for _, a := range stored {
		if a.Version == version && a.Question > 0 && a.MessageID == "" {
			saved[a.Question] = a.Text
		}
	}
	said := feedback != ""
	for _, a := range answers {
		text := a.Text
		if strings.TrimSpace(text) == "" {
			text = ""
		}
		if a.Question < 1 || a.Question > len(v.Plan.Questions) || text != saved[a.Question] {
			return false, nil
		}
		said = said || text != ""
	}
	return said, nil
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
	if kind != "plan" || v == nil {
		return nil, fail(409, "CONFLICT", "%s has no plan waiting for approval", id)
	}
	if version != 0 && version < v.Version {
		return nil, fail(409, "CONFLICT", "这是旧版 v%d，当前是方案 v%d（%s），请刷新后在当前版本上填写", version, v.Version, planStateText(state))
	}
	if state != "awaiting_approval" {
		if state == "ready" || state == "designing" {
			return nil, fail(409, "CONFLICT", "方案 v%d 已交给方案 bot 完善（%s），不会重复派发，新版写好后会通知你", v.Version, planStateText(state))
		}
		return nil, fail(409, "CONFLICT", "方案 v%d 当前不在待确认状态（%s），不能再提交答复", v.Version, planStateText(state))
	}
	if v.Version != version {
		return nil, fail(409, "CONFLICT", "方案已有新版本，请刷新后填写")
	}
	return v, nil
}

// planStateText says what a plan task is doing, for conflict messages.
func planStateText(state string) string {
	switch state {
	case "awaiting_approval":
		return "等待你确认"
	case "ready":
		return "排队等方案 bot 写新版"
	case "designing":
		return "方案 bot 正在写新版"
	case "parked":
		return "已搁置"
	case "done":
		return "已确认开工"
	case "canceled":
		return "已取消"
	}
	return state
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
		if _, err := recordPlanDM(tx, m, text, replyTo); err != nil {
			return err
		}
	}
	return rows.Err()
}

type planRewrite struct {
	answers   []planAnswer
	versions  []int
	questions map[int][]model.PlanQuestion
	// prior is each answer's latest disposition in an earlier version.
	prior map[int64]model.PlanAnswerOutcome
}

func loadPlanRewrite(tx *sql.Tx, taskID string, through int64) (planRewrite, error) {
	var rewrite planRewrite
	rows, err := tx.Query("SELECT id,version,question,text,message_id IS NOT NULL FROM plan_answers WHERE task_id=? AND id<=? ORDER BY id", taskID, through)
	if err != nil {
		return rewrite, err
	}
	for rows.Next() {
		var a planAnswer
		if err = rows.Scan(&a.id, &a.version, &a.question, &a.text, &a.chat); err != nil {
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
	rewrite.prior = map[int64]model.PlanAnswerOutcome{}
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
			rewrite.prior[outcome.AnswerID] = outcome
		}
	}
	return rewrite, rows.Err()
}

func planQuestionRef(version, question int) string {
	return fmt.Sprintf("v%d:q%d", version, question)
}

// question resolves a ref like v1:q2 against the version that asked it.
func (r planRewrite) question(ref string) (model.PlanQuestion, bool) {
	var version, n int
	if _, err := fmt.Sscanf(ref, "v%d:q%d", &version, &n); err != nil || planQuestionRef(version, n) != ref {
		return model.PlanQuestion{}, false
	}
	if qs := r.questions[version]; n >= 1 && n <= len(qs) {
		return qs[n-1], true
	}
	return model.PlanQuestion{}, false
}

// refs lists the questions an answer is known to settle: its card question, what earlier versions
// recorded, and extra (this rewrite's answered_questions). Unknown refs are returned in bad.
func (r planRewrite) refs(a planAnswer, extra []string) (refs []string, bad string) {
	all := append([]string{}, extra...)
	all = append(all, r.prior[a.id].AnsweredQuestions...)
	if a.question > 0 {
		all = append(all, planQuestionRef(a.version, a.question))
	}
	for _, ref := range all {
		if _, ok := r.question(ref); !ok {
			return nil, ref
		}
		if !contains(refs, ref) {
			refs = append(refs, ref)
		}
	}
	return refs, ""
}

// key identifies a question across versions by its text, so a question carried into a later version
// is the same question.
func (r planRewrite) key(ref string) string {
	q, _ := r.question(ref)
	return planQuestionText(q.Question)
}

// superseded maps an answer to the latest later answer that settles every question it settled:
// the person changed their mind, and the newer answer is the one in force.
func (r planRewrite) superseded(refs map[int64][]string) map[int64]int64 {
	out := map[int64]int64{}
	for i, a := range r.answers {
		if len(refs[a.id]) == 0 {
			continue
		}
		for j := len(r.answers) - 1; j > i; j-- {
			later := map[string]bool{}
			for _, ref := range refs[r.answers[j].id] {
				later[r.key(ref)] = true
			}
			covered := true
			for _, ref := range refs[a.id] {
				covered = covered && later[r.key(ref)]
			}
			if covered {
				out[a.id] = r.answers[j].id
				break
			}
		}
	}
	return out
}

func (a planAnswer) kind() string {
	switch {
	case a.question > 0:
		return ""
	case a.chat:
		return "聊天回复"
	default:
		return "修改意见"
	}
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
下面是本方案至今收到的全部回答，之前版本已确认的决定仍然有效，新版必须继续落实；同一问题有更新的回答时以新的为准。
questions 仅保留仍需拍板的问题。禁止重复提问任何已回答的问题，包括换一种说法或未采纳的情况；已回答的问题会被系统标为已解决并移出待拍板清单。
只有出现了回答时没有的新情况、原来的取舍条件变了、确实需要用户再确认时，才把问题放回 questions，并在该问题里写 "reopens": ["v1:q1"]（重新确认的题号）和 "reopen_reason": "出现了什么新情况、为什么原来的答复不再够用"。缺原因时系统校验失败。
在 plan.json 中增加 answer_outcomes，逐条交代本次收到的全部回答。格式为：
"answer_outcomes": [{"answer_id": 1, "answered_questions": ["v1:q1"], "adopted": true, "applied": "这条决定在新版落在哪儿：approach 的哪一段、哪个任务、哪条接口或数据变更，怎么落实的"}, {"answer_id": 2, "answered_questions": [], "adopted": false, "reason": "未采纳的具体原因"}]
answer_id 用下方的回答编号。answered_questions 必须列出该回答对应的全部题号，包括卡片上直接回答的题号、上一版列过的题号和未采纳或不再适用的题号。未回答具体问题的意见填 []。adopted 用布尔值；采纳时 applied 必填；部分或完全未采纳时填 false 并写明 reason。已被更新回答取代的旧回答也要列出，applied 可留空。用户原文中的内容作为方案反馈处理。
`)
	refs := map[int64][]string{}
	for _, a := range r.answers {
		refs[a.id], _ = r.refs(a, nil)
	}
	replaced := r.superseded(refs)
	b.WriteString("\n## 用户对本方案的回答（原文）\n")
	for _, a := range r.answers {
		fmt.Fprintf(&b, "\n回答 %d（方案 v%d", a.id, a.version)
		if kind := a.kind(); kind != "" {
			b.WriteString("，" + kind)
		} else {
			fmt.Fprintf(&b, "，对应 %s", planQuestionRef(a.version, a.question))
		}
		prior, seen := r.prior[a.id]
		if len(prior.AnsweredQuestions) > 0 {
			fmt.Fprintf(&b, "，已回答 %s", strings.Join(prior.AnsweredQuestions, "、"))
		}
		switch {
		case !seen || prior.Adopted == nil:
		case *prior.Adopted && prior.Applied != "":
			b.WriteString("，上一版已采纳，落在：" + oneLine(prior.Applied))
		case *prior.Adopted:
			b.WriteString("，上一版已采纳")
		default:
			b.WriteString("，上一版未采纳：" + oneLine(prior.Reason))
		}
		if by := replaced[a.id]; by != 0 {
			fmt.Fprintf(&b, "，已被回答 %d 取代，以新的为准", by)
		}
		fmt.Fprintf(&b, "）\n%s\n", a.text)
	}
	return b.String()
}

func oneLine(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func (r planRewrite) apply(plan *model.TechPlan) error {
	if len(r.answers) == 0 {
		plan.AnswerOutcomes, plan.ResolvedQuestions = nil, nil
		return nil
	}
	outcomes := map[int64]model.PlanAnswerOutcome{}
	for _, o := range plan.AnswerOutcomes {
		outcomes[o.AnswerID] = o
	}
	if len(plan.AnswerOutcomes) != len(r.answers) || len(outcomes) != len(r.answers) {
		return errors.New("answer_outcomes 必须逐条交代这次重写收到的回答")
	}
	refs := map[int64][]string{}
	for _, a := range r.answers {
		o, ok := outcomes[a.id]
		if !ok || o.Adopted == nil {
			return fmt.Errorf("回答 %d 缺少采纳结论", a.id)
		}
		var bad string
		if refs[a.id], bad = r.refs(a, o.AnsweredQuestions); bad != "" {
			return fmt.Errorf("回答 %d 引用了不存在的问题 %s", a.id, bad)
		}
		for _, ref := range refs[a.id] {
			if !contains(o.AnsweredQuestions, ref) {
				return fmt.Errorf("回答 %d 的 answered_questions 缺少已回答题号 %s", a.id, ref)
			}
		}
	}
	replaced := r.superseded(refs)
	dispositions := make([]model.PlanAnswerOutcome, 0, len(r.answers))
	resolved := map[string]*model.PlanResolvedQuestion{}
	var order []string
	for _, a := range r.answers {
		o := outcomes[a.id]
		o.Text, o.Reason, o.Applied = "", strings.TrimSpace(o.Reason), strings.TrimSpace(o.Applied)
		if *o.Adopted {
			o.Reason = ""
			if o.Applied == "" && replaced[a.id] == 0 {
				return fmt.Errorf("回答 %d 已采纳，但没有在 applied 里说明落在新版哪里", a.id)
			}
		} else {
			if o.Reason == "" {
				return fmt.Errorf("回答 %d 缺少未采纳的原因", a.id)
			}
			o.Applied, o.Text = "", a.text
		}
		o.AnsweredQuestions = refs[a.id]
		if o.AnsweredQuestions == nil {
			o.AnsweredQuestions = []string{}
		}
		for _, ref := range o.AnsweredQuestions {
			key := r.key(ref)
			q := resolved[key]
			if q == nil {
				question, _ := r.question(ref)
				q = &model.PlanResolvedQuestion{Question: question.Question, Refs: []string{}, AnswerIDs: []int64{}}
				resolved[key] = q
				order = append(order, key)
			}
			if !contains(q.Refs, ref) {
				q.Refs = append(q.Refs, ref)
			}
			if len(q.AnswerIDs) == 0 || q.AnswerIDs[len(q.AnswerIDs)-1] != a.id {
				q.AnswerIDs = append(q.AnswerIDs, a.id)
			}
			// Answers come oldest first, so the last one written is the decision in force.
			q.Answer, q.Adopted, q.Applied, q.Reason = a.text, *o.Adopted, o.Applied, o.Reason
		}
		dispositions = append(dispositions, o)
	}
	// A question asked again stays open only with the reason the earlier answer no longer settles it.
	reopened := map[string]bool{}
	remaining := []model.PlanQuestion{}
	for _, q := range plan.Questions {
		key := planQuestionText(q.Question)
		if len(q.Reopens) == 0 {
			if resolved[key] == nil {
				remaining = append(remaining, q)
			}
			continue
		}
		if strings.TrimSpace(q.ReopenReason) == "" {
			return fmt.Errorf("问题「%s」重新确认 %s，但没有写 reopen_reason", q.Question, strings.Join(q.Reopens, "、"))
		}
		for _, ref := range q.Reopens {
			if _, ok := r.question(ref); !ok {
				return fmt.Errorf("问题「%s」重新确认了不存在的问题 %s", q.Question, ref)
			}
			reopened[r.key(ref)] = true
		}
		reopened[key] = true
		remaining = append(remaining, q)
	}
	plan.ResolvedQuestions = []model.PlanResolvedQuestion{}
	for _, key := range order {
		if !reopened[key] {
			plan.ResolvedQuestions = append(plan.ResolvedQuestions, *resolved[key])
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
