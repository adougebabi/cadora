package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// ---------- investigations (design §7.8) ----------
//
// An investigation is a task of kind "investigate" that a dev bot's engine runs read-only on a space. It
// hands back a report (model.Investigation) instead of code: the conclusion goes to the person as a card,
// confident proposals become tasks, doubtful ones and open questions become decisions, and new facts wait
// in project memory for the person to confirm.

// agentRun: run kinds an engine does on behalf of a bot of the pool (budget, run caps, fallback engines).
func agentRun(kind string) bool {
	return kind == "dev" || kind == "design" || kind == "investigate" || kind == "plan"
}

// NewInvestigation is what PM (or the person) asks to look into.
type NewInvestigation struct {
	Question string   // the person's own words
	Hints    []string // what is already known: memory, earlier findings
	Images   []string // the person's chat images (screenshots of the problem)
	Space    string   // where to look: a space id, name or label ("" = any space of the project)
	// FollowUp continues an earlier investigation (a task ID) with what the person added (Question).
	FollowUp string
	// Discuss makes it a discussion with the plan bot (discuss.go) instead of an investigation.
	Discuss bool
	// Conversation and Message are where the request came from; the report goes back there.
	Conversation, Message string
}

// Investigation limits: what a report may carry into the flow.
const (
	maxProposals = 5
	maxQuestions = 3
	maxMemories  = 5
	MaxEvidence  = 20

	decisionInvestigationProposal = "investigate_proposal"
	investigationProposalCreate   = "create"
	investigationProposalDecline  = "skip"
)

func (s *Store) StartInvestigation(projectID string, in NewInvestigation) (*model.Task, error) {
	in.Question = strings.TrimSpace(in.Question)
	if in.Question == "" || utf8.RuneCountInString(in.Question) > 4000 {
		return nil, fail(400, "INVALID", "question must be 1 to 4000 characters")
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	conv := firstNonEmpty(in.Conversation, "pm:"+projectID)
	var id string
	err := s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
		now := s.now()
		if in.FollowUp != "" {
			t, err := taskTx(tx, in.FollowUp)
			if err != nil || t.ProjectID != projectID || t.Kind != "investigate" {
				return fail(400, "INVALID", "%s 不是这个项目的调查", in.FollowUp)
			}
			if t.State != "done" && t.State != "parked" {
				return fail(409, "BUSY", "%s 还在调查中，等它交回报告再补充", t.ID)
			}
			id = t.ID
			if taskFlagged(tx, id, flagJourney) {
				return fail(400, "INVALID", "%s 是整个功能的走通验收，不能补充提问，要重走用重试", id)
			}
			discuss := taskFlagged(tx, id, flagDiscuss)
			if discuss {
				if err := appendTranscript(tx, id, "他接着说", in.Question); err != nil {
					return err
				}
			}
			// The addition is the follow-up's prompt; the session (if the engine can resume) knows the rest.
			if _, err := tx.Exec("UPDATE tasks SET state='ready', parked_reason='', last_report=?, reported='', updated=? WHERE id=?",
				followUpHeading+in.Question, now, id); err != nil {
				return err
			}
			if len(in.Images) > 0 {
				tx.Exec("UPDATE tasks SET ref_images=? WHERE id=?", encodeJSON(in.Images), id)
			}
			closeDecisions(tx, id)
			var attempt int
			tx.QueryRow("SELECT COALESCE(MAX(attempt),0) FROM runs WHERE task_id=?", id).Scan(&attempt)
			if err := queueRun(tx, now, id, "investigate", t.BotID, attempt+1); err != nil {
				return err
			}
			_, err = insertMessage(tx, now, "group:"+projectID, "pm", "dispatch", map[string]any{"to": t.BotID, "taskId": id, "title": t.Title, "note": map[bool]string{true: "接着讨论：", false: "接着查："}[discuss] + truncate(in.Question, 120)})
			return err
		}
		var err error
		// A discussion is the plan bot's, on its strongest rung (RunTier follows the size).
		bot, label, size := "", "调查", "medium"
		if in.Discuss {
			if bot, _ = planBot(tx, projectID); bot == "" {
				return fail(409, "NO_PLAN_BOT", "讨论要由方案 bot 来答，这个项目还没有：到团队里加一个「方案」bot")
			}
			label, size = "讨论", "large"
		}
		if id, err = nextFreeID(tx, "task", "T-", "tasks"); err != nil {
			return err
		}
		title := label + "：" + truncate(strings.ReplaceAll(in.Question, "\n", " "), 40)
		var b strings.Builder
		b.WriteString("## 他的原话\n" + in.Question + "\n")
		if len(in.Hints) > 0 {
			b.WriteString("\n## 已知线索\n")
			for _, h := range in.Hints {
				if h = strings.TrimSpace(h); h != "" {
					b.WriteString("- " + h + "\n")
				}
			}
		}
		if _, err := tx.Exec("INSERT INTO tasks("+taskCols+") VALUES(?,?,'investigate',?,'ready','','','[]','[]',0,'','','','','[]',?,?,'[]','','[]')",
			id, projectID, title, now, b.String()); err != nil {
			return err
		}
		tx.Exec("UPDATE tasks SET want_space=?, origin_conv=?, origin_msg=? WHERE id=?", strings.TrimSpace(in.Space), conv, in.Message, id)
		if in.Discuss {
			if _, err := tx.Exec("UPDATE tasks SET bot_id=?, bot_pinned=1 WHERE id=?", bot, id); err != nil {
				return err
			}
			if err := addFlags(tx, id, flagDiscuss); err != nil {
				return err
			}
		}
		if len(in.Images) > 0 {
			tx.Exec("UPDATE tasks SET ref_images=? WHERE id=?", encodeJSON(in.Images), id)
		}
		// He is waiting for the answer: investigations go to the front of the queue.
		if err := enqueue(tx, id, "high", size); err != nil {
			return err
		}
		if err := setLabels(tx, id, []string{label}); err != nil {
			return err
		}
		if err := queueRun(tx, now, id, "investigate", bot, 1); err != nil {
			return err
		}
		where := ""
		if in.Space != "" {
			where = "，在 " + in.Space + " 上查"
		}
		_, err = insertMessage(tx, now, "group:"+projectID, "pm", "dispatch", map[string]any{"to": bot, "taskId": id, "title": title, "note": "我发起了" + label + where + "：" + truncate(in.Question, 120)})
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

// investigateSpaceOK: the space he named (id, name or label) when there is one, else a space of the project.
// A named space need not be assigned to the project: it may be the machine the app is deployed on.
func investigateSpaceOK(tx *sql.Tx, taskID, projectID, spaceID string, st model.ProjectSettings) bool {
	ok, _ := investigateSpaceOKErr(tx, taskID, projectID, spaceID, st)
	return ok
}

// investigateSpaceOKErr is investigateSpaceOK for the dispatch path: a failed read is an error.
func investigateSpaceOKErr(tx *sql.Tx, taskID, projectID, spaceID string, st model.ProjectSettings) (bool, error) {
	var want string
	if err := tx.QueryRow("SELECT want_space FROM tasks WHERE id=?", taskID).Scan(&want); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if want == "" {
		return spaceAllowedErr(tx, projectID, spaceID, "dev", st)
	}
	var name, labels string
	if err := tx.QueryRow("SELECT name, labels FROM spaces WHERE id=?", spaceID).Scan(&name, &labels); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	var ls []string
	decodeJSON(labels, &ls)
	return strings.EqualFold(want, spaceID) || strings.EqualFold(want, name) || containsFold(ls, want), nil
}

// runSpaceAllowed: whether the project lets the space take this run (an investigation: the space named
// for it). nextRun and waitReasons both decide with it.
func runSpaceAllowed(tx *sql.Tx, taskID, projectID, spaceID, kind string, st model.ProjectSettings) (bool, error) {
	if kind == "investigate" {
		return investigateSpaceOKErr(tx, taskID, projectID, spaceID, st)
	}
	return spaceAllowedErr(tx, projectID, spaceID, kind, st)
}

func containsFold(list []string, v string) bool {
	for _, x := range list {
		if strings.EqualFold(x, v) {
			return true
		}
	}
	return false
}

// followUpHeading starts what he added to a finished investigation or discussion.
const followUpHeading = "## 他补充的内容\n"

// OutPlaceholder is replaced by the space with the run's output directory.
const OutPlaceholder = "{{out}}"

// evidenceShape and stepsShape go with every report.json template: what the parser expects (model.Investigation).
const (
	evidenceShape = "evidence 必须是数组，每一项都是对象（{\"file\": …, \"note\": …} 或 {\"task_id\": …, \"note\": …}），不要写成字符串；只有文字说明时写 {\"note\": \"说明\"}，没有就给空数组。\n"
	stepsShape    = "journey.steps 必须是数组，每一项都是对象（{\"step\": …, \"status\": …, \"note\": …}），不要写成字符串；没有就给空数组。\n"
)

const investigateRules = `## 交付
你在做一次调查，不是开发。

规则：
- 不要改仓库里的文件，不要重启、停止、删除或修改任何服务、容器、数据和配置。只看，只读。
- 证据按这个顺序找，找到能下结论的就够了：他给的（截图、原话）→ 这台机器上能看到的（日志、进程、资源、配置）→ 从外部复现（curl、写 Playwright 脚本打开页面截图、看网络耗时）→ 读代码推断。
- 拿不到关键证据就不要猜：写进 need_evidence，说清楚要什么、他怎么拿（给出能直接复制的命令）。
- 证据文件（截图、日志片段、统计结果）放进 ` + OutPlaceholder + `/evidence/，每个文件尽量小（日志只留相关的几十行），最多 20 个。
- 需要临时脚本（比如 Playwright）也写在 ` + OutPlaceholder + `/ 下。

最后写 ` + OutPlaceholder + `/report.json（UTF-8，严格 JSON），格式：
{
  "conclusion": "写给他的几句话：看到了什么、原因是什么、建议怎么办。像同事说话，不堆术语",
  "reproduction": "一句话说清问题怎么出现（怎么操作、看到什么）；复现不了就写复现不了和原因",
  "evidence_level": "user | machine | external | code（这次结论主要靠哪一级证据）",
  "evidence": [{"file": "evidence/xxx.png", "note": "这个证据说明了什么"}, {"task_id": "T-123", "note": "引用以前任务的结论时写任务号，note 写一个短标签"}],
  "proposals": [{"title": "20 字以内", "brief": "给开发 bot 的说明", "criteria": ["当……时，应……"], "areas": ["相关目录或文件"], "confidence": "high 或 low"}],
  "questions": [{"question": "要他拍板的问题", "options": [{"label": "", "detail": "", "recommended": true}]}],
  "need_evidence": ["缺什么证据、怎么拿"],
  "memories": ["这次发现、以后用得上的事实，比如日志在哪、服务叫什么。不写密码和密钥"]
}
proposals 只写有证据支撑的改动；confidence=high 的会直接建成任务，拿不准的写 low，会先问他。没有就给空数组。
` + evidenceShape

// renderInvestigateBrief is the investigation's instructions: the question, what is known (the task's
// hints and the project's memory), and the report it must write.
func renderInvestigateBrief(tx *sql.Tx, taskID, projectID, title, brief, lastReport string, resuming bool) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s %s\n\n", taskID, title)
	b.WriteString(brief + "\n")
	rows, err := tx.Query("SELECT text FROM constraints WHERE project_id=? AND kind='fact' AND state='active' ORDER BY created DESC LIMIT 15", projectID)
	if err == nil {
		first := true
		for rows.Next() {
			var t string
			rows.Scan(&t)
			if first {
				b.WriteString("\n## 项目记忆（他以前说过的事实）\n")
				first = false
			}
			b.WriteString("- " + t + "\n")
		}
		rows.Close()
	}
	b.WriteString("\n## 代码\n当前目录是目标分支的只读副本，可以读、可以搜，改了也会被丢弃。\n\n")
	// Always in the brief: the space starts a fresh session when the old one cannot be continued.
	_ = resuming
	if strings.TrimSpace(lastReport) != "" {
		b.WriteString(lastReport + "\n\n（这是一次续查：上次的调查缺证据，他补充了上面的内容。）\n\n")
	}
	b.WriteString(investigateRules)
	var repo string
	if err := tx.QueryRow("SELECT repo FROM projects WHERE id=?", projectID).Scan(&repo); err == nil && !IsCadoraProject(repo, CadoraRepo) {
		b.WriteString(investigateCadoraRules)
	}
	return b.String()
}

// investigateResumePrompt continues the investigation's own session with what the person added.
func investigateResumePrompt(lastReport string) string {
	return lastReport + "\n\n他补充了上面的内容。接着调查，按原来的要求重新写 " + OutPlaceholder + "/report.json（完整的一份，不是增量）。" + evidenceShape
}

// finishInvestigation records an investigation's result: the card goes back to where it was asked, and the
// report's proposals, questions and memories are routed once the transaction is committed (after).
func (f *flowTx) finishInvestigation(runID, outcome string, r RunResult, botID, summary string, after *func()) error {
	t := f.t
	rep := r.Investigation
	if outcome != "succeeded" || rep == nil || strings.TrimSpace(rep.Conclusion) == "" {
		// One short reason on the card and in the retry brief; never the bot's whole write-up.
		why := shortReason(summary, "没有交回 report.json")
		if _, err := insertMessage(f.tx, f.now, "group:"+t.ProjectID, "bot:"+botID, "result", map[string]any{"taskId": t.ID, "phase": "result", "outcome": "fail", "headline": "调查没做完", "detail": why}); err != nil {
			return err
		}
		report := "调查没做完：" + why
		if added, _, ok := strings.Cut(t.LastReport, "\n\n上一次调查没做完："); strings.HasPrefix(t.LastReport, followUpHeading) {
			// Keep what he added for the retry.
			_ = ok
			report = added + "\n\n上一次调查没做完：" + why
		}
		return f.rework(report, "investigate")
	}
	clean(rep)
	cleanCadoraIssue(rep, f.p)
	var conv, origin string
	f.tx.QueryRow("SELECT origin_conv, origin_msg FROM tasks WHERE id=?", t.ID).Scan(&conv, &origin)
	conv = firstNonEmpty(conv, "pm:"+t.ProjectID)
	if taskFlagged(f.tx, t.ID, flagRepro) {
		return f.finishRepro(rep, r.Usecase, botID)
	}
	if taskFlagged(f.tx, t.ID, flagJourney) {
		return f.finishJourney(rep, botID, conv)
	}
	discuss := taskFlagged(f.tx, t.ID, flagDiscuss)
	if discuss {
		// Nothing comes of a discussion by itself.
		rep.Proposals, rep.Questions, rep.Memories, rep.NeedEvidence, rep.CadoraIssue = nil, nil, nil, nil, nil
		if err := appendTranscript(f.tx, t.ID, "你的回答", rep.Conclusion); err != nil {
			return err
		}
	}
	body := map[string]any{"taskId": t.ID, "title": t.Title, "report": rep}
	if discuss {
		body["discuss"] = true
	}
	card, err := insertMessage(f.tx, f.now, conv, "bot:"+botID, "investigation", body)
	if err != nil {
		return err
	}
	if conv != "group:"+t.ProjectID && !discuss {
		msg := "我调查完 " + t.ID + " 了，结论在详情里"
		if lead := truncate(firstLineOf(rep.Conclusion), 60); lead != "" {
			msg = t.ID + " 查明白了：" + lead
		}
		if err := f.say(botAuthor(botID), chatLine{Text: msg, Detail: rep.Conclusion}); err != nil {
			return err
		}
	}
	// The card is the report: PM does not report this task again (§7.6), only what it leads to.
	if _, err := f.tx.Exec("UPDATE tasks SET state='done', summary=?, parked_reason='', last_report='', reported='done', updated=? WHERE id=?",
		truncate(rep.Conclusion, 300), f.now, t.ID); err != nil {
		return err
	}
	if err := f.reportCadoraIssue(runID, rep); err != nil {
		return err
	}
	s, projectID, taskID, cardID := f.s, t.ProjectID, t.ID, card.ID
	*after = func() { s.routeInvestigation(projectID, taskID, cardID, conv, origin, rep) }
	return nil
}

// shortReason is the first non-empty line of s, cut to a sentence's length, or fallback.
func shortReason(s, fallback string) string {
	for _, line := range strings.Split(s, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return truncate(line, 120)
		}
	}
	return fallback
}

var evidenceTaskID = regexp.MustCompile(`^T-\d+$`)

// clean trims a report to what the flow takes.
func clean(rep *model.Investigation) {
	if len(rep.Proposals) > maxProposals {
		rep.Proposals = rep.Proposals[:maxProposals]
	}
	if len(rep.Questions) > maxQuestions {
		rep.Questions = rep.Questions[:maxQuestions]
	}
	if len(rep.Memories) > maxMemories {
		rep.Memories = rep.Memories[:maxMemories]
	}
	if len(rep.Evidence) > MaxEvidence {
		rep.Evidence = rep.Evidence[:MaxEvidence]
	}
	rep.Reproduction = truncate(strings.TrimSpace(rep.Reproduction), 200)
	for i := range rep.Evidence {
		// Only a task ID the card can link to; anything else would be a chip leading nowhere.
		if id := strings.TrimSpace(rep.Evidence[i].TaskID); evidenceTaskID.MatchString(id) {
			rep.Evidence[i].TaskID = id
		} else {
			rep.Evidence[i].TaskID = ""
		}
	}
	switch rep.EvidenceLevel {
	case "user", "machine", "external", "code":
	default:
		rep.EvidenceLevel = "code"
	}
	for i := range rep.Proposals {
		if rep.Proposals[i].Confidence != "high" {
			rep.Proposals[i].Confidence = "low"
		}
	}
}

// Routed is what became of a report's items; it is written onto the card.
type Routed struct {
	Tasks     []string `json:"tasks"`     // tasks created from confident proposals
	Decisions []string `json:"decisions"` // doubtful proposals and questions waiting for him
	Memories  []string `json:"memories"`  // suggested memories (IDs)
	Errors    []string `json:"errors,omitempty"`
}

func (s *Store) routeInvestigation(projectID, taskID, cardID, conv, origin string, rep *model.Investigation) {
	var out Routed
	bot := s.firstDevBot(projectID)
	var batch []NewTask
	for _, p := range rep.Proposals {
		if p.Confidence != "high" {
			continue
		}
		batch = append(batch, proposalTask(p, taskID, bot))
	}
	if len(batch) > 0 {
		if bot == "" {
			out.Errors = append(out.Errors, "没有可用的开发 bot，建议没能建成任务")
		} else if tasks, err := s.CreateTasks(projectID, "", batch); err != nil {
			out.Errors = append(out.Errors, err.Error())
		} else {
			ids := []string{}
			for _, t := range tasks {
				ids = append(ids, t.ID)
				if t.ParentID != "" && !contains(ids, t.ParentID) {
					ids = append(ids, t.ParentID)
				}
				out.Tasks = append(out.Tasks, t.ID)
			}
			s.SetTaskOrigin(projectID, ids, conv, origin)
		}
	}
	for _, p := range rep.Proposals {
		if p.Confidence == "high" {
			continue
		}
		d, err := s.proposalDecision(projectID, taskID, p)
		if err != nil {
			out.Errors = append(out.Errors, err.Error())
			continue
		}
		out.Decisions = append(out.Decisions, d)
	}
	for _, q := range rep.Questions {
		if strings.TrimSpace(q.Question) == "" || len(q.Options) < 2 {
			continue
		}
		for i := range q.Options {
			if q.Options[i].ID == "" {
				q.Options[i].ID = fmt.Sprintf("o%d", i+1)
			}
		}
		d, err := s.AskDecision(projectID, taskID, q.Question, q.Options)
		if err != nil {
			out.Errors = append(out.Errors, err.Error())
			continue
		}
		out.Decisions = append(out.Decisions, d.ID)
	}
	for _, m := range rep.Memories {
		if mem, err := s.Remember(projectID, m, []string{"调查"}, "", "investigate", true); err == nil {
			out.Memories = append(out.Memories, mem.ID)
		}
	}
	s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		var body string
		if err := tx.QueryRow("SELECT body FROM messages WHERE id=?", cardID).Scan(&body); err != nil {
			return err
		}
		var b map[string]any
		json.Unmarshal([]byte(body), &b)
		b["routed"] = out
		_, err := tx.Exec("UPDATE messages SET body=? WHERE id=?", encodeJSON(b), cardID)
		return err
	})
}

func proposalTask(p model.InvestigationProposal, from, bot string) NewTask {
	crit := []model.Criterion{}
	for _, c := range p.Criteria {
		if c = strings.TrimSpace(c); c != "" {
			crit = append(crit, model.Criterion{Text: c})
		}
	}
	brief := strings.TrimSpace(p.Brief)
	brief += fmt.Sprintf("\n\n（来自调查 %s，证据见那次调查的报告）", from)
	return NewTask{Title: truncate(firstNonEmpty(p.Title, "调查提出的改动"), 60), Brief: brief, Criteria: crit, Areas: p.Areas, Bot: bot, Pool: true, By: "pm"}
}

// proposalDecision asks the person about a proposal the investigation was not sure of.
func (s *Store) proposalDecision(projectID, taskID string, p model.InvestigationProposal) (string, error) {
	var id string
	err := s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		var err error
		if id, err = nextFreeID(tx, "decision", "D-", "decisions"); err != nil {
			return err
		}
		q := fmt.Sprintf("%s 建议「%s」，但把握不大：%s。要建任务吗？", taskID, p.Title, truncate(p.Brief, 120))
		opts := []model.Option{
			{ID: investigationProposalCreate, Label: "建任务", Detail: "按这个建议建任务，交给开发 bot"},
			{ID: investigationProposalDecline, Label: "先不做", Detail: "记在调查报告里，不建任务", Recommended: true},
		}
		now := s.now()
		if _, err := tx.Exec("INSERT INTO decisions(id,project_id,task_id,question,options,state,created,kind) VALUES(?,?,?,?,?,'open',?,?)", id, projectID, taskID, q, encodeJSON(opts), now, decisionInvestigationProposal); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT INTO investigation_proposals(decision_id,project_id,task_id,proposal) VALUES(?,?,?,?)", id, projectID, taskID, encodeJSON(p)); err != nil {
			return err
		}
		_, err = insertMessage(tx, now, "pm:"+projectID, "pm", "decision", map[string]any{"decisionId": id, "taskId": taskID, "question": q, "options": opts})
		return err
	})
	return id, err
}

func (s *Store) prepareProposalTask(d model.Decision) (*preparedTask, error) {
	var raw string
	if err := s.db.QueryRow("SELECT proposal FROM investigation_proposals WHERE decision_id=?", d.ID).Scan(&raw); err != nil {
		return nil, err
	}
	var p model.InvestigationProposal
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return nil, err
	}
	bot := s.firstDevBot(d.ProjectID)
	if bot == "" {
		return nil, fail(409, "NO_BOT", "没有可用的开发 bot")
	}
	return s.prepareTask(d.ProjectID, proposalTask(p, d.TaskID, bot))
}

func (s *Store) createFromProposal(tx *sql.Tx, d model.Decision, task *preparedTask) error {
	deps, err := loadDepIndex(tx, d.ProjectID)
	if err != nil {
		return err
	}
	var cards dispatchBatch
	if err := s.insertTask(tx, d.ProjectID, task, nil, &cards, deps); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE tasks AS created SET origin_conv=source.origin_conv, origin_msg=source.origin_msg
		FROM tasks AS source WHERE created.id=? AND source.id=? AND source.origin_conv<>'' AND source.origin_msg<>''`,
		task.id, d.TaskID); err != nil {
		return err
	}
	return cards.post(tx, s.now(), d.ProjectID)
}

// firstDevBot is the first enabled dev bot with an engine: the pool's starting point for tasks the flow
// creates (the pool hands them to whichever suitable bot is free).
func (s *Store) firstDevBot(projectID string) string {
	var id string
	s.db.QueryRow("SELECT id FROM bots WHERE project_id=? AND role='dev' AND enabled=1 AND deleted=0 AND engine_key<>'' ORDER BY position, id LIMIT 1", projectID).Scan(&id)
	return id
}
