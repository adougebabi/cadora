package pm

import (
	"encoding/json"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// Task drafts: for a bigger request PM first shows the person what it would build (a plain summary, the
// task list folded under it, and a 「按这个建 / 我再改改」card) and builds only once they agree. The draft
// is the create_tasks arguments, kept on the draft message itself, so confirming runs exactly what the
// person saw.

const (
	draftKey      = "draft"      // body field: the create_tasks arguments (JSON text)
	draftStateKey = "draftState" // body field: open, created, superseded
	draftOptBuild = "build"
	draftOptEdit  = "edit"
)

// DraftThreshold: create_tasks with more tasks than this, or with any design=true task, needs a draft
// the person agreed to (or their explicit word to skip it, direct_reason).
const DraftThreshold = 2

type draftArgs struct {
	Title        string
	Summary      string
	SerialReason string `json:"serial_reason"`
	CriteriaOK   string `json:"criteria_ok"`
	SplitOK      string `json:"design_split_ok"`
	Tasks        []struct {
		Title         string
		Brief         string
		Side          string
		Module        string
		Areas, Labels []string
		Criteria      []string
		Deps          []string
		Design        bool
		Size          string
		Bot           string
		Images        *[]string
	}
}

// needsDraft says why create_tasks must go through a draft first ("" = it need not).
func needsDraft(args string) string {
	var in struct {
		Tasks []struct{ Design bool }
	}
	json.Unmarshal([]byte(args), &in)
	if len(in.Tasks) > DraftThreshold {
		return fmt.Sprintf("一次要建 %d 个任务", len(in.Tasks))
	}
	for _, x := range in.Tasks {
		if x.Design {
			return "要先出设计"
		}
	}
	return ""
}

// propose posts the draft and its confirmation card. Images are pinned now, so confirming later builds
// the tasks with the pictures the person was talking about when they saw the draft.
func (t *tools) propose(args string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	var in draftArgs
	if err := json.Unmarshal([]byte(args), &in); err != nil || len(in.Tasks) == 0 {
		return fail(fmt.Errorf("参数不对：需要 summary 和 tasks 数组"))
	}
	if strings.TrimSpace(in.Summary) == "" {
		return fail(fmt.Errorf("要写 summary：用两三句话跟他说打算怎么做、为什么这么拆"))
	}
	if len(in.Tasks) > 8 {
		return fail(fmt.Errorf("一次最多建 8 个任务"))
	}
	if err := needsSplit(len(in.Tasks), func(i int) (string, string, string) {
		return in.Tasks[i].Title, in.Tasks[i].Size, ""
	}); err != nil {
		return fail(err)
	}
	titles, deps := make([]string, len(in.Tasks)), make([][]string, len(in.Tasks))
	for i, x := range in.Tasks {
		titles[i], deps[i] = x.Title, x.Deps
	}
	if err := serialChainError(titles, deps, in.SerialReason); err != nil {
		return fail(err)
	}
	briefs, criteria := make([]string, len(in.Tasks)), make([][]string, len(in.Tasks))
	for i, x := range in.Tasks {
		briefs[i], criteria[i] = x.Brief, x.Criteria
	}
	if err := criteriaLintError(titles, briefs, criteria, t.recentSaid(), in.CriteriaOK); err != nil {
		return fail(err)
	}
	if err := designSplitError(args, in.SplitOK); err != nil {
		return fail(err)
	}
	var raw map[string]any
	json.Unmarshal([]byte(args), &raw)
	delete(raw, "summary")
	// Interface changes go through the design stage by default: turn design on in the draft (he sees it
	// and can still say no), instead of letting a UI task start development without a prototype.
	var designed []string
	if idx := t.missingDesign(args); len(idx) > 0 {
		tasks, _ := raw["tasks"].([]any)
		for _, i := range idx {
			if i < len(tasks) {
				if m, ok := tasks[i].(map[string]any); ok {
					m["design"] = true
					in.Tasks[i].Design = true
					designed = append(designed, in.Tasks[i].Title)
				}
			}
		}
	}
	if tasks, ok := raw["tasks"].([]any); ok {
		recent := t.recentImages()
		for _, x := range tasks {
			if m, ok := x.(map[string]any); ok {
				if _, named := m["images"]; !named {
					m["images"] = recent
				}
			}
		}
	}
	conv := t.conversation()
	body := map[string]any{
		"text":        strings.TrimSpace(in.Summary),
		"detail":      draftDetail(in),
		draftKey:      encodeArgs(raw),
		draftStateKey: "open",
		"draftSource": t.sourceMsg, // the request the draft answers: built tasks report back to it
	}
	m := model.Message{ConversationID: conv, Body: body}
	if conv == "pm:"+t.projectID {
		t.addDraftFields(body, in)
	}
	q := fmt.Sprintf("先按这 %d 个任务开工吗？", len(in.Tasks))
	if in.Title != "" {
		q = fmt.Sprintf("「%s」先按这 %d 个任务开工吗？", in.Title, len(in.Tasks))
	}
	d, err := t.st.AskPMDecision(t.projectID, "", q, "", []model.Option{
		{ID: draftOptBuild, Label: "没问题，开工吧", Recommended: true},
		{ID: draftOptEdit, Label: "再调整一下"},
	}, &m)
	if err != nil {
		return fail(err)
	}
	res := map[string]any{"draft": m.ID, "decision": d.ID,
		"note": "草案和确认卡已经发给他了。回复里不要再罗列任务，一句话说明在等他确认即可"}
	if len(designed) > 0 {
		res["designAdded"] = designed
		res["note"] = "草案和确认卡已经发给他了。「" + strings.Join(designed, "」「") + "」改的是界面，已按设计环节带上 design=true（先出原型）；回复里一句话说明在等他确认，并提一句这几项会先出设计"
	}
	return jsonText(res), "出了任务草案"
}

func (t *tools) addDraftFields(body map[string]any, in draftArgs) {
	tasks := make([]map[string]any, 0, len(in.Tasks))
	count := 0
	for _, x := range in.Tasks {
		side := x.Side
		if side != "前端" && side != "后端" {
			// Older providers only send labels, paths and titles.
			hints := strings.Join(x.Labels, " ") + " " + strings.Join(x.Areas, " ") + " " + x.Title
			side = "后端"
			if strings.Contains(hints, "前端") || strings.Contains(hints, "web/") || strings.Contains(hints, "页面") || x.Design && !strings.Contains(hints, "后端") {
				side = "前端"
			}
		}
		// A design draft represents the design work that is created in front of its dev task.
		// After confirmation the card switches to the created dev task's actual assignee.
		role := "dev"
		if x.Design {
			role = "design"
		}
		_, selected := t.pickExecutor(x.Bot, role, draftSize(x.Size))
		name := "自动分派"
		if x.Design || strings.TrimSpace(x.Bot) != "" {
			name = selected
			if name == "" {
				name = "待分派"
			}
		}
		criteria := []string{}
		for _, c := range x.Criteria {
			if c = strings.TrimSpace(c); c != "" {
				criteria = append(criteria, c)
			}
		}
		count += len(criteria)
		tasks = append(tasks, map[string]any{"title": x.Title, "side": side, "botName": name, "criteria": criteria})
	}
	body["summary"], body["tasks"], body["criteriaCount"] = body["text"], tasks, count
}

func draftSize(size string) string {
	if size == "" {
		return "medium"
	}
	return size
}

// confirm builds the open draft (or the named one) through create_tasks.
func (t *tools) confirm(args string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	var in struct {
		Draft string
	}
	json.Unmarshal([]byte(args), &in)
	m := t.openDraft(t.conversation(), in.Draft)
	if m == nil {
		return fail(fmt.Errorf("没有等他确认的草案"))
	}
	return t.buildDraft(m)
}

func (t *tools) buildDraft(m *model.Message) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	raw, _ := m.Body[draftKey].(string)
	source := t.sourceMsg
	if s, _ := m.Body["draftSource"].(string); s != "" {
		t.sourceMsg = s
	}
	t.confirmed = true
	out, summary := t.run("create_tasks", raw)
	t.confirmed, t.sourceMsg = false, source
	var result struct {
		Error   string
		Created []struct{ ID, Bot string }
	}
	if err := json.Unmarshal([]byte(out), &result); err != nil {
		return fail(err)
	}
	if result.Error != "" && len(result.Created) == 0 {
		return out, summary
	}
	ids, names := []string{}, []string{}
	for _, c := range result.Created {
		ids = append(ids, c.ID)
		name := c.Bot
		if task, err := t.st.Task(c.ID); err == nil {
			if bot, err := t.st.Bot(task.BotID); err == nil && bot.Name != "" {
				name = bot.Name
			}
		}
		names = append(names, name)
	}
	if err := t.finishDraft(m, "created", ids, names); err != nil {
		return fail(err)
	}
	return out, summary
}

func (t *tools) conversation() string {
	if t.conv != "" {
		return t.conv
	}
	return "pm:" + t.projectID
}

// openDraft is the newest open draft of the conversation (or the one with this message id).
func (t *tools) openDraft(conv, id string) *model.Message {
	msgs, _ := t.st.Messages(conv)
	for i := len(msgs) - 1; i >= 0; i-- {
		m := msgs[i]
		if st, _ := m.Body[draftStateKey].(string); st == "open" && (id == "" || m.ID == id) {
			return &m
		}
	}
	return nil
}

func (t *tools) finishDraft(m *model.Message, state string, ids, names []string) error {
	if id, _ := m.Body["decisionId"].(string); id != "" {
		return t.st.FinishPMDraft(t.projectID, id, state, ids, names)
	}
	m.Body[draftStateKey] = state
	return t.st.UpdateMessage(m.ID, m.Body)
}

// draftDetail is the task list the person reads under the summary.
func draftDetail(in draftArgs) string {
	var b strings.Builder
	for i, x := range in.Tasks {
		fmt.Fprintf(&b, "%d. %s", i+1, x.Title)
		var tags []string
		if x.Module != "" {
			tags = append(tags, x.Module)
		}
		if x.Design {
			tags = append(tags, "先出原型")
		}
		if x.Size != "" && x.Size != "medium" {
			tags = append(tags, map[string]string{"small": "小", "large": "大"}[x.Size])
		}
		if len(x.Deps) > 0 {
			tags = append(tags, "等 "+strings.Join(x.Deps, "、"))
		}
		if len(tags) > 0 {
			b.WriteString("（" + strings.Join(tags, "，") + "）")
		}
		b.WriteString("\n")
		for _, c := range x.Criteria {
			b.WriteString("   - " + c + "\n")
		}
	}
	return strings.TrimRight(b.String(), "\n")
}

func encodeArgs(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// draftState is the open draft for PM's turn state ("" when none).
func (a *Agent) draftState(conv string) string {
	t := &tools{st: a.Store, conv: conv}
	m := t.openDraft(conv, "")
	if m == nil {
		return ""
	}
	text, _ := m.Body["text"].(string)
	detail, _ := m.Body["detail"].(string)
	return fmt.Sprintf("\n## 等他确认的任务草案（%s）\n%s\n%s\n他同意（点了「没问题，开工吧」或口头说可以）就调用 confirm_draft；他要改，就按他的意见重新 propose_tasks。\n", m.ID, truncate(text, 200), truncate(detail, 800))
}
