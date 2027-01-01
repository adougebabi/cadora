package pm

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// ReportSteps bounds a report turn's model calls (a prototype review looks at pictures first).
const ReportSteps = 6

// ReportMarker starts the note PM gets when a task it created from the person's message has an outcome
// (design §7.6). It is a system notice, not something the person said.
const ReportMarker = provider.ReportMarker

// reportTools are the tools PM may use while reporting: looking only, never changing anything.
var reportTools = []string{"view_prototype", "view_images", "get_task", "task_runs", "project_status", "list_tasks", "recall", "diagnose", "engine_quota", "task_log"}

// Watch reports task outcomes back to the person until ctx ends (design §7.6).
func (a *Agent) Watch(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := a.Store.ReportQueueProgress(); err != nil {
				a.Log.Printf("pm: queue progress: %v", err)
			}
			if err := a.Store.WatchUnclaimed(); err != nil {
				a.Log.Printf("pm: unclaimed runs: %v", err)
			}
			if err := a.Store.ReleaseStalePrototypes(); err != nil {
				a.Log.Printf("pm: stale prototypes: %v", err)
			}
			if err := a.Store.FinishStaleTriages(); err != nil {
				a.Log.Printf("pm: stale triages: %v", err)
			}
			if err := a.Store.FinishStaleMergeReviews(); err != nil {
				a.Log.Printf("pm: stale merge reviews: %v", err)
			}
			a.ReportPending()
			a.AutoDecisions()
			if time.Since(a.retroChecked) >= RetroCheckEvery {
				a.retroChecked = time.Now()
				a.RetroPending()
			}
			a.AutomationsDue()
		}
	}
}

// ReportPending queues one PM turn per unreported task outcome. Each outcome is marked as reported first,
// so a failing model never makes PM repeat itself.
func (a *Agent) ReportPending() {
	reps, err := a.Store.PendingReports()
	if err != nil {
		a.Log.Printf("pm: pending reports: %v", err)
		return
	}
	for _, r := range reps {
		if err := a.Store.MarkReported(r.TaskID, r.Key); err != nil {
			a.Log.Printf("pm: mark %s reported: %v", r.TaskID, err)
			continue
		}
		r := r
		a.enqueue(job{conversation: r.Conversation, report: &r})
	}
}

// reportTurn tells him about one or more task outcomes in one turn and (at most) one reply: outcomes that
// piled up while PM was busy are told together instead of one model turn each.
func (a *Agent) reportTurn(ctx context.Context, projectID string, reps ...*store.Report) error {
	if len(reps) == 0 {
		return nil
	}
	r := reps[0]
	note, err := a.reportNote(r)
	if err != nil {
		return err
	}
	if len(reps) > 1 {
		var b strings.Builder
		fmt.Fprintf(&b, "下面 %d 条系统通知是同一段时间里攒下的任务结果。合成一条回复告诉他：先说最要紧的（卡住、要他拍板的），做完的一句带过；都是他不关心的琐碎结果就只回复 SKIP。\n\n", len(reps))
		b.WriteString("### 1\n" + note)
		for i, x := range reps[1:] {
			n, err := a.reportNote(x)
			if err != nil {
				return err
			}
			fmt.Fprintf(&b, "\n\n### %d\n%s", i+2, n)
		}
		note = b.String()
	}
	pmBot := a.pmBot(projectID)
	a.setPM(pmBot, "working", "回报 "+r.TaskID)
	defer a.setPM(pmBot, "idle", "")

	allowed := reportTools
	gated := false
	if proto, ok := strings.CutPrefix(r.Key, "prototype:"); ok && a.Store.PrototypeGate(proto) == "pending" {
		if !provider.AcceptsImages(a.model(projectID)) {
			// PM cannot look at it: it goes to him at once, as before the gate.
			if err := a.Store.ReleasePrototype(r.TaskID); err != nil {
				return err
			}
		} else {
			gated = true
			allowed = append(slices.Clone(reportTools), "review_prototype")
		}
		// Whatever PM concludes (or if it concludes nothing), the prototype does not stay held.
		defer func() {
			if err := a.Store.ReleasePrototype(r.TaskID); err != nil {
				a.Log.Printf("pm: release prototype %s: %v", r.TaskID, err)
			}
		}()
	}
	extra := "（回报时只能查看，可用的工具：" + strings.Join(allowed, "、") + "；不要建任务或改动任何东西。）"
	if gated {
		extra = "（这一版还没给他看，系统先交给你把关。可用的工具：" + strings.Join(allowed, "、") + "。看完一定要用 review_prototype 下结论：判 back 会直接按你的 notes 打回给设计 bot，他不会看到这一版，这时只回复 SKIP；判 pass 原型才发给他，再按上面的要求回复他。）"
	}
	if strings.HasPrefix(r.Key, "triage:") {
		allowed = append(slices.Clone(reportTools), triageTools...)
		extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）"
		// Whatever PM did, the triage ends with this turn: still parked means he decides.
		defer func() {
			if err := a.Store.FinishTriage(r.TaskID); err != nil {
				a.Log.Printf("pm: finish triage %s: %v", r.TaskID, err)
			}
		}()
	}
	if strings.HasPrefix(r.Key, "stall:") {
		allowed = append(slices.Clone(reportTools), triageTools...)
		extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）"
	}
	if strings.HasPrefix(r.Key, "gaps:") {
		allowed = append(slices.Clone(reportTools), "create_tasks", "update_task_criteria")
		extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）"
		defer func() {
			if err := a.Store.FinishGaps(r.TaskID); err != nil {
				a.Log.Printf("pm: finish gaps %s: %v", r.TaskID, err)
			}
		}()
	}
	if strings.HasPrefix(r.Key, "merge_review:") {
		allowed = append(slices.Clone(reportTools), "view_evidence", "sign_merge")
		extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）"
		// Signed, sent back, or not decided: the review ends with this turn (undecided goes to him).
		defer func() {
			if err := a.Store.FinishMergeReview(r.TaskID); err != nil {
				a.Log.Printf("pm: finish merge review %s: %v", r.TaskID, err)
			}
		}()
	}
	issueSource := ""
	switch kind, _, _ := strings.Cut(r.Key, ":"); kind {
	case "cadora_issue":
		issueSource = "investigation"
		allowed = append(slices.Clone(reportTools), cadoraIssueTools...)
		extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）"
		// Filed, skipped or failed: PM looks at an investigation's finding once.
		defer func() {
			if err := a.Store.FinishCadoraIssueReport(r.TaskID); err != nil {
				a.Log.Printf("pm: finish cadora issue report %s: %v", r.TaskID, err)
			}
		}()
	case "triage", "stall":
		p, err := a.Store.Project(projectID)
		if err != nil {
			a.Log.Printf("pm: project %s: %v", projectID, err)
		} else if !store.IsCadoraProject(p, store.CadoraRepo) {
			issueSource = kind
			allowed = append(allowed, cadoraIssueTools...)
			extra = "（可用的工具：" + strings.Join(allowed, "、") + "。）\n\n" + cadoraIssueHint
		}
	}
	reply, reasoning, err := a.lookTurn(ctx, projectID, r.Conversation, note+"\n\n"+extra, allowed, false, issueSource, reportEffort(reps))
	if err != nil {
		return fmt.Errorf("report %s: %w", r.TaskID, err)
	}
	if gated && a.Store.PrototypeGate(strings.TrimPrefix(r.Key, "prototype:")) == "auto_back" {
		return nil // sent back without him: nothing for his chat (the group shows the hand-back)
	}
	if reply == "" || strings.HasPrefix(strings.ToUpper(reply), "SKIP") {
		return nil
	}
	text, detail := store.FormatPMText(reply, "")
	body := map[string]any{"text": text, "taskId": r.TaskID}
	saveReasoning(body, a.model(projectID).Name(), reasoning)
	if detail != "" {
		body["detail"] = detail
	}
	_, err = a.Store.PostMessage(r.Conversation, "pm", "text", body)
	return err
}

// lookTurn runs only allowed tools. issueSource is the system notice a cadora issue filed in this turn comes
// from ("" when the turn cannot file one). Report and retro requests keep the full tool catalog for prompt caching.
func (a *Agent) lookTurn(ctx context.Context, projectID, conv, note string, allowed []string, automation bool, issueSource, effort string) (string, *string, error) {
	resolve := a.model
	if automation && a.AutomationModel != nil {
		resolve = a.AutomationModel
	}
	llm := resolve(projectID)
	if llm == nil {
		return "", nil, &provider.SetupError{Message: "PM 还没选模型。到 PM 的 bot 卡片里选一个 API 引擎实例。"}
	}
	msgs, err := a.context(projectID, conv)
	if err != nil {
		return "", nil, err
	}
	msgs = append(msgs, provider.Message{Role: "user", Content: note})
	tools := toolset(a.Store, projectID, "", a.Issues)
	tools.issueSource = issueSource
	tools.vision = provider.AcceptsImages(llm)
	defs := tools.defs()
	if automation {
		defs = slices.DeleteFunc(defs, func(tool provider.Tool) bool {
			return !slices.Contains(allowed, tool.Function.Name)
		})
	}
	for i := 0; i < ReportSteps; i++ {
		req := provider.Request{Messages: msgs, Tools: defs, MaxTokens: pmMaxOutputTokens, DisableThinking: true, Effort: effort}
		if i == ReportSteps-1 {
			req.NoToolCalls = true // last call: answer from what was found
		}
		res, err := llm.Chat(ctx, req)
		if err != nil {
			return "", nil, err
		}
		a.recordUsage(projectID, llm, res)
		m := res.Message
		m.Role = "assistant"
		if len(m.ToolCalls) == 0 || req.NoToolCalls {
			// Reports, retros and automations name only this project's tasks (T-756).
			return strings.TrimSpace(a.scrubber(projectID)(m.Content)), m.ReasoningContent, nil
		}
		msgs = append(msgs, m)
		for _, tc := range m.ToolCalls {
			out := jsonText(map[string]string{"error": "这一轮只能用这些工具：" + strings.Join(allowed, "、")})
			if slices.Contains(allowed, tc.Function.Name) {
				out, _ = tools.run(tc.Function.Name, tc.Function.Arguments)
			}
			msgs = append(msgs, provider.Message{Role: "tool", ToolCallID: tc.ID, Name: tc.Function.Name, Content: out})
		}
		if look := tools.takeLooks(); look != nil {
			msgs = append(msgs, *look)
		}
	}
	return "", nil, nil
}

// reportNote tells PM what happened. Its first line is a plain statement of the outcome.
func (a *Agent) reportNote(r *store.Report) (string, error) {
	t, err := a.Store.Task(r.TaskID)
	if err != nil {
		return "", err
	}
	var head string
	switch {
	case strings.HasPrefix(r.Key, "decision:"):
		q := ""
		if ds, _ := a.Store.DecisionsFor(t.ProjectID, "open"); ds != nil {
			for _, d := range ds {
				if d.ID == strings.TrimPrefix(r.Key, "decision:") {
					q = d.Question
				}
			}
		}
		head = fmt.Sprintf("%s「%s」需要你拍板：%s", t.ID, t.Title, firstOr(q, "见决策卡片"))
	case r.Key == "done":
		head = fmt.Sprintf("%s「%s」做完了。%s", t.ID, t.Title, truncate(t.Summary, 200))
	case r.Key == "parked":
		head = fmt.Sprintf("%s「%s」停下了：%s", t.ID, t.Title, firstOr(t.ParkedReason, "原因未记录"))
	case r.Key == "canceled":
		head = fmt.Sprintf("%s「%s」已取消。", t.ID, t.Title)
	case strings.HasPrefix(r.Key, "prototype:"):
		return a.prototypeNote(r, t)
	case strings.HasPrefix(r.Key, "triage:"):
		return a.triageNote(r, t), nil
	case strings.HasPrefix(r.Key, "merge_review:"):
		return a.mergeReviewNote(r, t), nil
	case strings.HasPrefix(r.Key, "children:"):
		return a.stuckChildrenNote(r, t)
	case strings.HasPrefix(r.Key, "stall:"):
		return a.stallNote(r, t), nil
	case strings.HasPrefix(r.Key, "gaps:"):
		return a.gapsNote(t), nil
	case strings.HasPrefix(r.Key, "cadora_issue:"):
		return a.cadoraIssueNote(t)
	}
	var b strings.Builder
	b.WriteString(ReportMarker + strings.TrimSpace(head) + "\n\n")
	b.WriteString("这是系统通知，不是他新发的消息。这个任务是你因为他的一条消息建的，现在有了结果，要回到对话里告诉他。\n")
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	fmt.Fprintf(&b, "\n任务：%s「%s」，状态 %s\n", t.ID, t.Title, t.State)
	if t.Summary != "" {
		fmt.Fprintf(&b, "结果摘要：%s\n", truncate(t.Summary, 600))
	}
	if t.LastReport != "" && r.Key != "done" {
		fmt.Fprintf(&b, "最近的失败报告：\n%s\n", truncate(t.LastReport, 800))
	}
	if t.Kind == "parent" {
		tasks, _ := a.Store.Tasks(t.ProjectID)
		b.WriteString("子任务：\n")
		for _, c := range tasks {
			if c.ParentID == t.ID {
				fmt.Fprintf(&b, "- %s「%s」%s %s\n", c.ID, c.Title, c.State, truncate(c.Summary, 120))
			}
		}
	}
	b.WriteString(`
怎么回：
- 像同事在微信里同步一样，第一人称口语先说结果（成了还是卡在哪）以及接下来怎么处理，控制在 2–3 句内；不要念「任务：… / 状态：…」这种模板字段，也别把状态码或日志铺在正文里。
- 失败的检查项每条只用一句短话概括（如「c1 超时」「c3 报样式规则错误，首处 web/src/pages/task.tsx:47」），不要粘贴完整测试输出或几十行文件路径。
- 如果结果回答了他当时的问题，直接告诉他答案；需要细节可以用 get_task、task_runs、project_status 查，但这次不能建任务或改动任何东西。
- 需要附日志、请求数、错误码等技术细节时，正文只留人话，细节放进 <details>…</details> 里由系统折叠。
- 只是他不关心的琐碎细节、没必要打扰他的，只回复 SKIP。`)
	return b.String(), nil
}

// stuckChildrenNote tells PM that sub-tasks of a container were canceled or stopped. The container stays in
// progress (it is done only when every sub-task is merged); PM sums up which ones and why, and asks the
// person what to do: retry them, add replacements, or close the container.
func (a *Agent) stuckChildrenNote(r *store.Report, t *model.Task) (string, error) {
	tasks, err := a.Store.Tasks(t.ProjectID)
	if err != nil {
		return "", err
	}
	var stuck, rest []string
	for _, c := range tasks {
		if c.ParentID != t.ID {
			continue
		}
		switch c.State {
		case "canceled":
			stuck = append(stuck, fmt.Sprintf("- %s「%s」已取消：%s", c.ID, c.Title, firstOr(truncate(c.ParkedReason, 200), "取消时没有记录原因")))
		case "parked":
			why := firstOr(c.ParkedReason, "原因未记录")
			if c.LastReport != "" {
				why += "；最近的报告：" + truncate(strings.SplitN(strings.TrimSpace(c.LastReport), "\n", 2)[0], 200)
			}
			stuck = append(stuck, fmt.Sprintf("- %s「%s」停下了：%s", c.ID, c.Title, why))
		default:
			rest = append(rest, fmt.Sprintf("- %s「%s」%s", c.ID, c.Title, c.State))
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」有 %d 个子任务被取消或停下了，它先保持进行中，等他决定。\n\n", ReportMarker, t.ID, t.Title, len(stuck))
	b.WriteString("这是系统通知，不是他新发的消息。这个需求容器自己没有代码，只有子任务全部合并后才会自动完成。\n")
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	b.WriteString("\n被取消或停下的子任务：\n" + strings.Join(stuck, "\n") + "\n")
	if len(rest) > 0 {
		b.WriteString("\n其他子任务：\n" + strings.Join(rest, "\n") + "\n")
	}
	b.WriteString(`
怎么回：
- 像同事口头汇总一样，第一人称说清楚哪几个子任务停了或取消了、各自卡在哪、剩下的进展怎样；别罗列模板字段或堆状态码，技术细节放进 <details>…</details>。
- 顺带给个建议让他拍板：是重试停下的、补个替代任务，还是这部分先不要了把容器关掉（关掉不影响其他子任务）。
- 这次只能查看（get_task、task_runs 等），不能建任务或改动任何东西。`)
	return b.String(), nil
}

// prototypeNote asks PM to review a new prototype before the person does: look at it against what they
// asked for and the mockups, then say whether to approve or send it back, and what to change.
func (a *Agent) prototypeNote(r *store.Report, t *model.Task) (string, error) {
	var b strings.Builder
	version := ""
	if p, err := a.Store.Prototype(strings.TrimPrefix(r.Key, "prototype:")); err == nil {
		version = fmt.Sprintf("第 %d 版", p.Version)
	}
	held := a.Store.PrototypeGate(strings.TrimPrefix(r.Key, "prototype:")) == "pending"
	if held {
		fmt.Fprintf(&b, "%s%s「%s」%s原型交上来了，还没给他看。\n\n", ReportMarker, t.ID, t.Title, version)
		b.WriteString("这是系统通知，不是他新发的消息。系统先把原型交给你把关：你判不过的就直接打回，不占他的注意力；你判通过的才发给他确认。\n")
	} else {
		fmt.Fprintf(&b, "%s%s「%s」%s原型交上来了，等他确认。\n\n", ReportMarker, t.ID, t.Title, version)
		b.WriteString("这是系统通知，不是他新发的消息。原型卡片（提修改意见 / 确认通过）系统已经发给他了；你要做的是先替他把关。\n")
	}
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	b.WriteString(`
怎么做：
- 先用 view_prototype 看这一版（截图和他给的参考图会直接给你看）；有上一版时可以对比上一版和他的修改意见，确认改到了。
- 自己对照他当时的要求、参考图和设计规范下判断，不要转述设计 bot 的说明。
- 回复：第一句直接说结论（建议过还是建议打回改一版），然后像对图一样把重点问题顺着聊清楚（哪个页面、哪里不对、改成什么），别套固定小标题模板；问题多时正文留最要紧的两三处，完整清单放进 <details>…</details>。
- 你看不了图（工具说看不了）时，照实说只能根据说明判断，并提醒他在设置里给 PM 换能看图的模型。
`)
	if held {
		b.WriteString(`- 看完用 review_prototype 下结论。明显没做到他的要求、和参考图对不上、有明显的视觉或回归问题就判 back，notes 逐条写清哪里不对、改成什么；截图看不出来的（动效、交互）列为待确认，不单独作为打回理由。`)
	} else {
		b.WriteString(`- 这次只能看，不能改动任何东西；他同意你的意见后会自己点卡片，或让你把意见交给设计 bot。`)
	}
	return b.String(), nil
}

// AutoDecisions takes the recommendation of reversible decisions he left unanswered past the project's
// timeout, and hands each choice to PM like his own answer, so PM carries it out and tells him.
func (a *Agent) AutoDecisions() {
	msgs, err := a.Store.AutoDecisions()
	if err != nil {
		a.Log.Printf("pm: timed-out decisions: %v", err)
	}
	for _, m := range msgs {
		a.Handle(m)
	}
}

// triageTools are the tools PM may change things with while triaging a stuck verification.
var triageTools = []string{"update_task_criteria", "task_action", "reassign_task", "start_investigation", "create_tasks"}

// triageNote asks PM to decide why a verification keeps failing before the person is asked (store/triage.go).
func (a *Agent) triageNote(r *store.Report, t *model.Task) string {
	if kind := strings.TrimPrefix(r.Key, "triage:"); kind != "" && (kind[0] < '0' || kind[0] > '9') {
		return a.engineeringTriageNote(r, t, kind)
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」的验收卡住了：%s。\n\n", ReportMarker, t.ID, t.Title, firstOr(t.ParkedReason, "多次没过"))
	b.WriteString("这是系统通知，不是他新发的消息。系统没有直接找他，先交给你判断：是验收标准本身有问题，还是做法不对。\n")
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	b.WriteString("\n验收标准和最近一次的结果：\n")
	for _, c := range t.Criteria {
		fmt.Fprintf(&b, "- %s [%s] %s\n", c.ID, firstOr(c.Status, "未验"), c.Text)
	}
	for _, c := range t.Checks {
		fmt.Fprintf(&b, "  检查 %s（标准 %s）：%s\n", c.ID, strings.Join(c.Criteria, ","), firstOr(c.Run, func() string {
			if c.HTTP != nil {
				return c.HTTP.URL
			}
			return ""
		}()))
	}
	if t.LastReport != "" {
		fmt.Fprintf(&b, "\n最近的失败报告：\n%s\n", truncate(t.LastReport, 1500))
	}
	b.WriteString(a.runsDigest(t.ID))
	b.WriteString(`
怎么做（最近的运行和日志附在上面，不够再用 task_runs、task_log 查；三选一）：
1. 标准本身有问题：写死了像素（「= N px」）、文案不是他说过的、和设计稿或别的标准矛盾、根本没法检查、检查命令写错了。用 update_task_criteria 改成能验证的说法（尺寸写成约束：≥、≤、不溢出、跨页一致；文案只保留他原话里有的），reason 写清为什么原来的过不了。改完系统会拿同一份代码重新验收，不用再开发一轮。不能为了让它通过而降低他明确要求的东西。
2. 标准没问题，是做法不对：用 task_action back_to_dev，note 里写清楚开发 bot 这次具体要怎么改（哪个文件、哪个思路换掉、上次的报告说明了什么），不要只说「再试一次」。
3. 你判断不了，或者要他取舍（要不要放宽他说过的要求、还做不做）：什么都不改，回复里用 1–2 句说清卡在哪、你的建议，系统会把决定交给他；失败的检查项每条只用一句短话概括（如「- c1 未通过：超时」「- c3 未通过：web/src/pages/task.tsx:47（共 40 处）」），不要贴完整日志或长列表。
回复：做了 1 或 2 时一句话说做了什么、为什么；都是小事、他不需要知道时只回复 SKIP。`)
	return b.String()
}

// mergeReviewNote asks PM to sign a verified task's merge before he is asked (store/merge_signoff.go).
func (a *Agent) mergeReviewNote(r *store.Report, t *model.Task) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」验收全部通过了，等你签字合并。\n\n", ReportMarker, t.ID, t.Title)
	b.WriteString("这是系统通知，不是他新发的消息。他把验收通过后的合并交给你：你看过证据没问题就合并，事后告诉他；他还没看到这个任务。\n")
	if said := a.Store.MessageText(r.MessageID); said != "" {
		fmt.Fprintf(&b, "\n他当时说：「%s」\n", truncate(said, 400))
	}
	if t.Summary != "" {
		fmt.Fprintf(&b, "\n开发和验收摘要：%s\n", truncate(t.Summary, 600))
	}
	b.WriteString(`
怎么做：
- 先用 view_evidence 看验收截图和每条标准的结论，对照他当时的要求和参考图。
- 没问题就用 sign_merge（merge），summary 一句话写看了什么、为什么可以合并；合并后系统会告诉他是你签的字、可以让你回滚，你只回复 SKIP。
- 截图里能看出明显不对（和要求对不上、样式乱了、另一端坏了）就用 sign_merge（back），notes 逐条写清；也只回复 SKIP。
- 截图看不出来、拿不准（动效、交互、要他取舍的）就什么都不签，一两句说清你看到了什么、哪里拿不准，系统会把合并交给他。`)
	return b.String()
}

// engineeringTriageNote asks PM to deal with an engineering stop (a merge that keeps conflicting, a merge
// check, a verification that cannot start…) before he is asked (store/triage.go).
func (a *Agent) engineeringTriageNote(r *store.Report, t *model.Task, kind string) string {
	what := map[string]string{
		"merge_conflict_cap": "合并冲突交回开发处理到上限了，还是合不进去",
		"merge_check":        "合并前的检查没过，空间不会自己重试",
		"merge_failed":       "合并连续几次都没成功",
		"merge_network":      "合并连续多次连不上 GitHub，是网络问题，不是代码的问题，不用交回开发；网络恢复后重试合并就行",
		"verify_failed":      "验收还没执行就中断了（多半是验收环境的问题，不是代码的问题）",
		"verify_env":         "验收跑了，但验收环境或检查脚本出了问题（浏览器起不来、服务挂了、检查命令报错或超时），这一轮结果不可信，没有交回开发。看日志判断：是环境坏了就告诉他要修什么，或者用 start_investigation 派人查；查明其实是任务自己的问题（比如脚本一直在等页面上不存在的元素）就用 task_action back_to_dev 交回开发",
		"knowledge_failed":   "知识更新没能写进仓库",
		"plan_failed":        "技术方案没写出来",
		"repro":              "开发前要先复现问题，但照用例做没有复现，或者用例说得不清楚",
		"journey_failed":     "各个任务都合并了，但按真实用法把整个功能走一遍没走通",
		"design_failed":      "设计停下来了，不能自动重试",
		"repeat_failure":     "连续两次因为同一个原因失败，系统没有再重试",
		"tool_blocked":       "要用的工具被引擎的权限拦住了，系统没有再重试",
	}[kind]
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」%s。\n\n", ReportMarker, t.ID, t.Title, firstOr(what, "停下来了"))
	b.WriteString("这是系统通知，不是他新发的消息。这是工程上的问题，他也只能点「重试」，所以先交给你处理。\n")
	if t.ParkedReason != "" {
		fmt.Fprintf(&b, "\n停下的原因：%s\n", truncate(t.ParkedReason, 600))
	}
	if t.LastReport != "" {
		fmt.Fprintf(&b, "\n最近的报告：\n%s\n", truncate(t.LastReport, 1200))
	}
	b.WriteString(a.runsDigest(t.ID))
	if kind == "repro" {
		b.WriteString(`
怎么做：对照他的原话看报告。
- 用例写得含糊或写偏了：用 revise_usecase 改 text，会重新复现。只能说得更清楚，不能改掉他的要求。
- 照用例做本来就是好的：先想是不是条件没说全（什么版本、什么数据、多久之后），补进 text 再试；你也不知道就去问他是怎么遇到的，不要硬派开发。
- 这件事没法用脚本演示：revise_usecase 填 skip 和 reason。
回复：一句话告诉他现在能不能复现、你打算怎么办。`)
		return b.String()
	}
	if kind == "journey_failed" {
		fmt.Fprintf(&b, `
怎么做：报告里写了走到哪一步、看到了什么。
- 功能没做对或没接上：用 create_tasks 建修复任务，parent 填 %s，brief 写清卡在哪一步、现在看到什么、应该看到什么，不要只抄报错。几处问题就建几个，不要漏。修复合并后系统会自动从头再走一遍，不用你重试。
- 看不出原因：用 start_investigation 去查。
- 只是一次性的环境问题：task_action retry。
不要改低真实用法来让它通过。
回复：一句话告诉他整个功能还没走通、卡在哪、你安排了什么修复。`, t.ParentID)
		return b.String()
	}
	b.WriteString(`
怎么做（最近的运行和日志附在上面，不够再用 task_runs、task_log、diagnose 查）：
1. 一次性的（网络抖动、目标分支刚好在动、空间刚重启）：用 task_action retry 再跑这一步，note 写清你看到的原因。retry 只会再跑停下的这一步（验收或合并），不会交给开发 bot。
2. 是任务自己的代码或数据要改（合并冲突没解掉、脚本找不到元素、mock 里缺验收要的场景或数据、检查要求的行为没做出来）：用 task_action back_to_dev 交回开发 bot，note 逐条写清要改什么（冲突在哪些文件、缺哪个场景的 mock 数据、哪个检查要什么行为）。
3. 这个 bot 或引擎处理不了（冲突反复解不开、引擎一直报错）：用 reassign_task 换一个 bot，再 task_action retry。
4. 环境或仓库本身有问题（验收环境起不来、浏览器起不来、检查命令坏了、目标分支有问题）、原因看不出来：用 start_investigation 让 bot 去现场查，question 写清楚现象。
5. 是 cadora 自己的 bug 或缺了一环（工具被权限拦住、bot 提的问题他没处没法回答、流程走不下去）：用 create_tasks 建一个修复任务，写清现象和期望；再对这个任务用 task_action wait（wait_for 填修复任务），修好后它自动接着做，已有的方案、原型都保留。不要取消重建。
6. 都不合适、或者要他取舍（要不要放弃这个改动）：什么都不做，回复一两句说清卡在哪、你的建议，系统会把决定交给他。
同一个原因已经失败过两次的，不要 retry、也不要让他「重试一下」：先找到原因（2～5）。
回复：做了 1～5 时一句话说做了什么；他不需要知道的只回复 SKIP。`)
	return b.String()
}

// stallNote asks PM why a task is stuck and to fix it, before anyone has to notice (store/stall.go).
func (a *Agent) stallNote(r *store.Report, t *model.Task) string {
	st, _ := store.ParseStallKey(r.Key)
	what := map[string]string{
		"fails":   fmt.Sprintf("上次做成以后已经失败了 %d 次", st.Fails),
		"parked":  fmt.Sprintf("停下 %d 小时了，没有卡片等他、也没有人在处理", st.Hours),
		"waiting": fmt.Sprintf("等他处理已经 %d 小时了", st.Hours),
		"orphan":  fmt.Sprintf("状态是「%s」，但 %d 小时没有排队也没有在跑", t.State, st.Hours),
	}[st.Kind]
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」%s。\n\n", ReportMarker, t.ID, t.Title, firstOr(what, "好像卡住了"))
	b.WriteString("这是系统巡检发现的，不是他新发的消息，他可能还没注意到。先查清楚卡在哪，能自己解决的就解决。\n")
	fmt.Fprintf(&b, "\n任务：%s「%s」，状态 %s\n", t.ID, t.Title, t.State)
	if t.ParkedReason != "" {
		fmt.Fprintf(&b, "停下的原因：%s\n", truncate(t.ParkedReason, 400))
	}
	if t.LastReport != "" {
		fmt.Fprintf(&b, "最近的失败报告：\n%s\n", truncate(t.LastReport, 1000))
	}
	b.WriteString(a.runsDigest(t.ID))
	b.WriteString(`
怎么做（最近的运行和日志附在上面，从里面找共同的原因，不够再用 task_runs、task_log 查）：
1. 在等他的：看他有没有办法处理——bot 提的问题他有没有地方回答、卡片上的选项能不能解决问题。没有办法就是 cadora 缺了一环：用 create_tasks 建修复任务写清缺什么，再对这个任务用 task_action wait 等它。他有办法、只是还没顾上，就只回复 SKIP，不要催。
2. 反复失败的：同一个原因（工具被拦、环境坏了、cadora 的 bug）就建修复任务再 wait；做法不对、要开发改代码或补数据就 task_action back_to_dev，note 写清要怎么改；这个 bot 做不了就 reassign_task；原因看不出来用 start_investigation。
3. 停着或者没在跑的：能接着做的用 task_action retry 或 resume；看不出原因的用 start_investigation。
不要取消，不要让他点「重试」。
回复：做了什么一句话；需要他做的一两句说清是什么、为什么；没什么要他知道的只回复 SKIP。`)
	return b.String()
}

// runsDigest is the task's recent runs and the newest run's log tail, put into a note so PM does not spend
// two or three model steps fetching them first (8e).
func (a *Agent) runsDigest(taskID string) string {
	runs, err := a.Store.Runs(taskID)
	if err != nil || len(runs) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n最近的运行（新的在前）：\n")
	for i, r := range runs {
		if i == 6 {
			break
		}
		fmt.Fprintf(&b, "- %s %s %s %d 分钟 %s：%s\n", r.ID, r.Kind, r.State, r.Minutes, r.Engine, truncate(strings.ReplaceAll(r.Summary, "\n", " "), 160))
	}
	if run, _, lines, err := a.Store.TaskLogTail(taskID, 20); err == nil {
		fmt.Fprintf(&b, "\n%s 的日志最后 %d 行：\n", run, len(lines))
		for _, l := range lines {
			fmt.Fprintf(&b, "  %s\n", truncate(l, 160))
		}
	}
	return b.String()
}

// gapsNote tells PM the cases the AI verify bot found uncovered on a task (store/gaps.go). They hold nothing
// back; PM decides whether they are worth covering and who does it.
func (a *Agent) gapsNote(t *model.Task) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」验收时，验收 bot 觉得验收标准和检查漏了下面这些用例或场景（不影响这次验收结论）：\n\n", ReportMarker, t.ID, t.Title)
	b.WriteString("这是系统通知，不是他新发的消息。\n\n")
	gaps, _ := a.Store.TaskGaps(t.ID)
	for _, g := range gaps {
		b.WriteString("- " + g + "\n")
	}
	fmt.Fprintf(&b, "\n任务状态：%s\n", t.State)
	b.WriteString(`
怎么做：
1. 值得补、而且不用他拍板的（边界情况、空数据、超长文本、多行这类）：用 create_tasks 建一个补用例的任务（写清每个场景要在 mock 里造什么、检查断言什么），或者任务还没合并、补的内容属于这个任务的范围时，用 update_task_criteria 把它加进这个任务的验收标准。
2. 涉及要不要做、做到什么程度，需要他取舍的：回复一两句告诉他漏了什么、你的建议。
3. 不重要或者已经被别的检查覆盖：只回复 SKIP。
回复：做了 1 时一句话说建了什么；2 时说清要他决定什么；3 只回复 SKIP。`)
	return b.String()
}

// cadoraIssueTools let PM file a defect of the cadora platform and see what was filed before.
var cadoraIssueTools = []string{"report_cadora_issue", "list_cadora_issues"}

// cadoraIssueHint ends the triage and stall notes of every project but cadora itself.
const cadoraIssueHint = "确认是 cadora 自身的问题时，另外用 report_cadora_issue 提一条；这个任务怎么处理仍按上面的步骤"

// cadoraIssueNote gives PM an investigation that blames cadora itself (store/cadora_issue_report.go), to
// judge and file.
func (a *Agent) cadoraIssueNote(t *model.Task) (string, error) {
	rep, err := a.Store.InvestigationReport(t.ID)
	if err != nil {
		return "", err
	}
	if rep == nil {
		rep = &model.Investigation{Conclusion: t.Summary}
	}
	kind, reason := "bug", ""
	if rep.CadoraIssue != nil {
		kind, reason = rep.CadoraIssue.Kind, rep.CadoraIssue.Reason
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s%s「%s」查完了，调查 bot 认为原因在 cadora 平台本身。\n\n", ReportMarker, t.ID, t.Title)
	b.WriteString("这是系统通知，不是他新发的消息。调查结论的卡片系统已经发给他了，不用再转述；你要做的是判断要不要给 cadora 提一条 issue。\n")
	fmt.Fprintf(&b, "\n调查结论：%s\n", truncate(rep.Conclusion, 1500))
	fmt.Fprintf(&b, "复现方法：%s\n", firstOr(rep.Reproduction, "报告里没有写"))
	fmt.Fprintf(&b, "判断是 cadora 问题的依据：%s\n", firstOr(reason, "报告里没有写"))
	fmt.Fprintf(&b, "调查 bot 建议的类型：%s\n", kind)
	fmt.Fprintf(&b, `
怎么做：
1. 先自己判断是不是真的是 cadora 的问题：出在派工、引擎权限、bot 提问、流程、界面等平台能力上才算；是这个项目自己的代码、配置或环境问题就不算。依据不够时用查看类工具核实。
2. 是：用 report_cadora_issue 提一条，task_id 填 %s。缺陷（kind=bug）写 scene、symptom、impact、steps、expected、cause；缺少的能力（kind=improvement）写 current、wanted、why。issue 是公开的，只用通用说法，项目名、业务内容、文件名、地址、账号、任务编号一律不写；被退回时按提示改写再提。返回相似候选时，是同一个问题就填 same_as，不是就填 not_same。
3. 不是，或者核实不了：不要提，只回复 SKIP。
回复：提交后系统会自动把链接和公开的全文发给他，你用一句话说提了什么就行；没提成的说清原因；判断不是 cadora 的问题时只回复 SKIP。`, t.ID)
	return b.String(), nil
}
