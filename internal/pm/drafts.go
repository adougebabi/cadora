package pm

import (
	"encoding/json"
	"fmt"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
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
	Journey      *model.Journey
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
	var whole dispatchArgs
	json.Unmarshal([]byte(args), &whole)
	if err := t.usecaseError(whole); err != nil {
		return fail(err)
	}
	if err := journeyError(whole); err != nil {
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
	q := draftQuestion(in.Title, len(in.Tasks))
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
	if in.Journey != nil && strings.TrimSpace(in.Journey.Text) != "" {
		body["journey"] = in.Journey
	}
}

func draftSize(size string) string {
	if size == "" {
		return "medium"
	}
	return size
}

// confirm builds the named draft, or uses the latest draft in the conversation.
func (t *tools) confirm(args string) (string, string) {
	var in struct {
		Draft string
	}
	if err := json.Unmarshal([]byte(args), &in); err != nil {
		return jsonText(map[string]string{"error": "草案确认参数不是有效 JSON"}), ""
	}
	m, err := t.findDraft(t.conversation(), in.Draft)
	if err != nil {
		return draftRetry("读取草案失败", err)
	}
	if m == nil {
		return jsonText(map[string]string{"error": "没有找到可确认的草案"}), ""
	}
	return t.buildDraft(m)
}

func (t *tools) buildDraft(m *model.Message) (string, string) {
	if m.Body[draftStateKey] == "created" {
		entries, err := store.PMDraftEntries(m)
		if err != nil {
			return draftRetry("读取草案建单结果失败", err)
		}
		return draftResult(entries, true)
	}
	raw, _ := m.Body[draftKey].(string)
	build := *t
	build.confirmed, build.conv = true, m.ConversationID
	if m.Body["draftTaskIds"] == nil {
		build.draftID = m.ID
	} else {
		d, err := readDraftDispatch(*m)
		if err != nil {
			return draftRetry("读取草案任务关联失败", err)
		}
		d.confirm = true
		d.matches = make([]int, len(d.tasks))
		for i := range d.matches {
			d.matches[i] = i
		}
		build.buildingDraft = d
	}
	if s, _ := m.Body["draftSource"].(string); s != "" {
		build.sourceMsg = s
	}
	return build.run("create_tasks", raw)
}

func draftRetry(message string, err error) (string, string) {
	return jsonText(map[string]any{"error": fmt.Sprintf("%s，请重试：%v", message, err), "retryable": true}), ""
}

func draftResult(entries []store.PMDraftEntry, replay bool) (string, string) {
	var created []store.PMCreatedTask
	var existing []store.PMExistingTask
	for _, e := range entries {
		if e.Created != nil {
			created = append(created, *e.Created)
		}
		if e.Existing != nil {
			existing = append(existing, *e.Existing)
		}
	}
	return taskCreationResult(created, existing, nil, nil, replay)
}

func taskCreationResult(created []store.PMCreatedTask, existing []store.PMExistingTask, errs, linked []string, replay bool) (string, string) {
	res := map[string]any{"created": created}
	if len(linked) > 0 {
		res["alreadyLinked"] = linked
	}
	if len(existing) > 0 {
		res["notCreated"] = existing
		res["notCreatedWhy"] = "已有相似的未完成任务，没有重复建。要重做或重派就对原任务用 task_action（retry，可带 note）；他明确要再建一个时才传 duplicate_ok"
	}
	if len(errs) > 0 {
		res["error"] = strings.Join(errs, "；")
	}
	if len(created) == 0 {
		return jsonText(res), ""
	}
	ids := make([]string, len(created))
	for i, c := range created {
		ids[i] = c.ID
	}
	if replay {
		return jsonText(res), "查到这份草案已创建任务 " + strings.Join(ids, "、")
	}
	return jsonText(res), "建了 " + strings.Join(ids, "、") + " 并派工"
}

func (t *tools) conversation() string {
	if t.conv != "" {
		return t.conv
	}
	return "pm:" + t.projectID
}

func (t *tools) findDraft(conv, id string) (*model.Message, error) {
	msgs, err := t.st.Messages(conv)
	if err != nil {
		return nil, err
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		m := msgs[i]
		st, _ := m.Body[draftStateKey].(string)
		if m.Author == "pm" && m.Kind == "text" && (st == "open" || st == "created") && (id == "" || m.ID == id) {
			return &m, nil
		}
	}
	return nil, nil
}

func draftQuestion(title string, count int) string {
	if title != "" {
		return fmt.Sprintf("「%s」先按这 %d 个任务开工吗？", title, count)
	}
	return fmt.Sprintf("先按这 %d 个任务开工吗？", count)
}

// draftDetail is the task list the person reads under the summary.
func draftDetail(in draftArgs) string {
	var b strings.Builder
	b.WriteString(journeyDetail(in.Journey))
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

// draftState gives PM the latest draft to confirm or look up.
func (a *Agent) draftState(conv string) string {
	t := &tools{st: a.Store, conv: conv}
	m, _ := t.findDraft(conv, "")
	if m == nil {
		return ""
	}
	if m.Body[draftStateKey] == "created" {
		return fmt.Sprintf("\n最新的任务草案（%s）已处理。如果他再次确认这份草案，用 confirm_draft 查回已记录的任务编号。\n", m.ID)
	}
	text, _ := m.Body["text"].(string)
	detail, _ := m.Body["detail"].(string)
	return fmt.Sprintf("\n## 等他确认的任务草案（%s）\n%s\n%s\n他同意（点了「没问题，开工吧」或口头说可以）就调用 confirm_draft；如果他明确要求直接派工且指向这份草案，调用 create_tasks 时填 draft 草案编号，并沿用对应条目的说明、设计要求和验收标准。他要改，就按他的意见重新 propose_tasks。\n", m.ID, truncate(text, 200), truncate(detail, 800))
}

// draftOutcome turns a create_tasks result into PM's reply after the person
// confirmed a draft: what was created, which items matched tasks that already
// exist, and why nothing was built. The tool JSON (and its hints for the model,
// such as task_action and duplicate_ok) never reaches the chat.
// summary is the tool's one-line summary, kept when every item was created.
func draftOutcome(out, summary string) (text, detail string) {
	var res struct {
		Error      string
		Created    []struct{ ID string }
		NotCreated []struct{ ID string }
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return "我这次没能读到建单结果，可以在任务列表里核对。", ""
	}
	ids := func(items []struct{ ID string }) string {
		var s []string
		for _, it := range items {
			if it.ID != "" {
				s = append(s, it.ID)
			}
		}
		return strings.Join(s, "、")
	}
	created, existing := ids(res.Created), ids(res.NotCreated)
	var parts []string
	switch {
	case created != "" && existing != "":
		parts = append(parts, fmt.Sprintf("我新建了 %s 并派工；另外 %d 项已经建过，这次没有重复建：%s", created, len(res.NotCreated), existing))
	case created != "" && summary != "":
		parts = append(parts, "我"+summary)
	case created != "":
		parts = append(parts, fmt.Sprintf("我建了 %s 并派工", created))
	case existing != "":
		parts = append(parts, fmt.Sprintf("这 %d 项已经建过，这次没有重复建：%s", len(res.NotCreated), existing))
	}
	if res.Error != "" {
		if len(parts) == 0 {
			parts = append(parts, "我这次没能建任务，原因见下方")
		} else {
			parts = append(parts, "还有部分没建成，原因见下方")
		}
		detail = res.Error
	}
	if len(parts) == 0 {
		parts = append(parts, "我这次没有新建任务")
	}
	return strings.Join(parts, "；") + "。", detail
}
