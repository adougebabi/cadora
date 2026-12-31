package pm

import (
	"context"
	"fmt"
	"strings"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// Automatic retrospectives (docs/pm-retro-plan.md, step 2). Code decides when one is due and gathers the
// issue list; PM writes it in one turn that may only look and propose rules. A week with nothing recurring
// gets a template line and no model call.

// RetroCheckEvery is how often Watch asks the store whether a retrospective is due.
const RetroCheckEvery = 10 * time.Minute

// retroTools: looking, plus proposing a rule (which still waits for the person's approval).
var retroTools = append(append([]string{}, reportTools...), "retro", "propose_knowledge")

// RetroPending queues a PM turn for each retrospective that is due. Each is claimed first, so a failing
// model never makes PM repeat itself.
func (a *Agent) RetroPending() {
	jobs, err := a.Store.DueRetros()
	if err != nil {
		a.Log.Printf("pm: due retrospectives: %v", err)
	}
	for _, j := range jobs {
		j := j
		if j.Kind == store.RetroWeekly && len(j.Digest.Issues) == 0 && len(j.Rules) == 0 && len(j.Proposals) == 0 {
			if err := a.Store.RetroQuiet(&j); err != nil {
				a.Log.Printf("pm: quiet week for %s: %v", j.ProjectID, err)
			}
			continue
		}
		a.enqueue(job{conversation: "pm:" + j.ProjectID, retro: &j})
	}
}

func (a *Agent) retroTurn(ctx context.Context, j *store.RetroJob) error {
	pmBot := a.pmBot(j.ProjectID)
	a.setPM(pmBot, "working", "复盘")
	defer a.setPM(pmBot, "idle", "")
	conv := "pm:" + j.ProjectID
	reply, reasoning, err := a.lookTurn(ctx, j.ProjectID, conv, retroNote(j), retroTools, false, "", effortThink)
	var writeUp string // the message the card below asks about
	if err == nil && reply != "" {
		text, detail := store.FormatPMText(reply, "")
		body := map[string]any{"text": text}
		saveReasoning(body, a.model(j.ProjectID).Name(), reasoning)
		if detail != "" {
			body["detail"] = detail
		}
		var m *model.Message
		if m, err = a.Store.PostMessage(conv, "pm", "text", body); err == nil {
			writeUp = m.ID
		}
	}
	if j.Kind == store.RetroSignalRun && err == nil && reply != "" {
		// The person's answer goes back to PM as a chat message; PM then carries the change out.
		d, derr := a.Store.AskPMDecision(j.ProjectID, "", "要按我上面说的改吗？", j.Signal.String(), []model.Option{
			{ID: "apply", Label: "按你说的做", Detail: "我接着去建任务、提规则或调整安排", Recommended: true},
			{ID: "skip", Label: "先不做", Detail: "这件事这周不再提"},
		}, nil)
		if derr == nil {
			derr = a.Store.SetRetroDecision(j.ID, d.ID)
		}
		if derr == nil {
			derr = a.Store.LinkDecisionAbout(j.ProjectID, d.ID, writeUp)
		}
		err = derr
	}
	if j.Kind == store.RetroHotspotRun {
		// The hold needs a way out even when the write-up failed: the card names the target on its own.
		id, derr := a.Store.OpenRetroDecision(j)
		if derr == nil && writeUp != "" {
			derr = a.Store.LinkDecisionAbout(j.ProjectID, id, writeUp)
		}
		if derr != nil && err == nil {
			err = derr
		}
	}
	if err != nil {
		return fmt.Errorf("retro %s %s: %w", j.Kind, j.Key, err)
	}
	return nil
}

// retroNote is the system note for a retrospective turn: what kind it is, how to write it, and the data.
func retroNote(j *store.RetroJob) string {
	var b strings.Builder
	b.WriteString(ReportMarker)
	switch j.Kind {
	case store.RetroWeekly:
		fmt.Fprintf(&b, "到每周复盘的时间了（%s 这一周）。\n\n", day(j.Digest.Since))
		b.WriteString("这是系统通知，不是他新发的消息。下面是代码按数据整理好的问题清单（issues 按类型、同类按花费排好），previous 是再前一周的清单，rules 是最近批准的规则和批准时间。\n")
		b.WriteString(`
怎么写（发在私聊里，口语、先说结论，不要罗列字段名）：
1. 做错了什么、为什么：挑花费最高、最反复的几条，每条说清属于流程、任务安排、需求理解、能力边界还是你自己（PM）把关的问题，带任务编号；他打回时的原话要引用。
2. 做得好的：一次就过的任务有什么共同点，一两句。
3. 怎么改：以后都该遵守的做法，用 propose_knowledge 提成 rules/ 下的规则（他批准才生效，同一件事别重复提）；流程或任务安排上的建议直接说。
4. 上期的规则管用吗：对照 rules 的批准时间，看它针对的那类问题在 previous 和这周有没有变少，管用就说管用，没用就建议改或撤。没有 rules 就省略这一段。
digest.rejectKinds 是他这周打回意见按类型的条数（visual 视觉、requirement 需求理解、regression 回归、process 流程、other 其他）：这是机器没拦住、靠他自己发现的问题，在第 1 段里说哪一类最多、为什么没被检查拦住、能不能加一道检查。
digest.regressionTests 是这周合并的任务新留下的回归测试数（改动前失败、改动后通过的），和 rejectKinds 里的 regression（他自己发现的回归）对比着说：测试在变多、他发现的回归在变少，才说明回归在被机器守住。
digest.spend 是这周的花费按用途分：work 开发设计、verify 验收合并、fix 失败调查和冲突修复、pm 你自己的调用。fix 和 pm 加起来是协调成本，占比明显上升时在第 1 段说一句原因。
env_failure 是网络、引擎进程、工作区这类环境故障，不是任务或 bot 能力的问题，归到环境，建议修空间或引擎，不要建议重做任务。
数字只用清单里的，不要自己估。细节多时正文只留结论和最要紧的三条，其余放进 <details>…</details>。
`)
	case store.RetroHotspotRun:
		fmt.Fprintf(&b, "「%s」反复出问题了：%s\n\n", j.Issue.Subject, j.Issue.Detail)
		b.WriteString("这是系统通知，不是他新发的消息。在他确认之前，你不能再给这个目标建任务或重跑这些任务（工具会拒绝）。issue 是这个问题的证据，digest 是最近两周的整体清单。\n")
		b.WriteString(`
怎么写（发在私聊里，口语、先说结论）：
1. 前几次为什么不行：引用他打回时的原话，说清是需求没对齐、做法不对、验收没看到，还是超出了 bot 的能力。
2. 这次换什么做法，和之前有什么不同，具体到怎么拆、先验证什么。
3. 如果判断 bot 做不好（比如照着 GIF 手写 SVG 动画、像素级还原复杂视觉），直接说，并给替代方案（用现成素材或库、降低还原度、他本地调好再接入）。
写完后系统会发一张「按新做法继续 / 先别派了」的卡片给他，你不用自己发。需要时可以用 get_task、task_runs、view_prototype 看细节。以后都该遵守的做法可以用 propose_knowledge 提规则。
`)
		fmt.Fprintf(&b, "\nissue：%s\n", jsonText(j.Issue))
	case store.RetroSignalRun:
		fmt.Fprintf(&b, "系统巡检发现一项指标明显变差了：%s。\n\n", j.Signal.String())
		b.WriteString("这是系统通知，不是他新发的消息。signal 是这项指标（含义见 detail），digest 是最近 7 天的问题清单，previous 是再前 7 天的。\n")
		b.WriteString(`
怎么写（发在私聊里，口语、先说结论，三到五句，不要罗列字段名）：
1. 变差了多少，最可能的原因，带任务编号；需要时用 get_task、task_runs、retro 查证据，别猜。
2. 只提一个最值得做的具体改法：以后都要遵守的做法，写成规则用 propose_knowledge 提；要改代码、加检查的，说清楚要建什么任务；是安排问题的，说清楚怎么调整。
3. 写完后系统会发「按你说的做 / 先不做」的卡片给他，他同意后你会收到他的回复，再去执行（建任务等）。现在不要建任务。
数字只用 signal 和清单里的，不要自己估。
`)
		fmt.Fprintf(&b, "\nsignal：%s\n", jsonText(j.Signal))
	}
	fmt.Fprintf(&b, "\ndigest：%s\n", jsonText(j.Digest))
	if j.Previous != nil {
		fmt.Fprintf(&b, "\nprevious：%s\n", jsonText(map[string]any{"totals": j.Previous.Totals, "kinds": kindCounts(j.Previous)}))
	}
	if len(j.Rules) > 0 {
		fmt.Fprintf(&b, "\nrules：%s\n", jsonText(j.Rules))
	}
	if len(j.Proposals) > 0 {
		b.WriteString("\n另外看一下最近几周系统巡检提过的优化项（proposals：signal 是当时的指标，choice 是他的选择，apply 是同意了，valueNow 是这周的数值）：同意了的，数值有没有好转；没好转就说，并建议换个做法。单独成一段，没有变化就一句话带过。\n")
		fmt.Fprintf(&b, "proposals：%s\n", jsonText(j.Proposals))
	}
	if len(j.Checkup) > 0 {
		fmt.Fprintf(&b, "\n最后单独一段「规则体检」。下面是代码统计的结果：最近两周 %d 次 bot 运行的简报各带了哪些规则（full 是带了全文的次数，listed 是只带了标题的次数），以及每条规则的问题（note）。\n", j.CheckupRuns)
		b.WriteString(`把下面列出的逐条处理掉，用 propose_knowledge 改写对应的规则文件（path 用它原来的路径；只改要改的字段，其余沿用），直接生效，不用他批准。目标是规则变少，不是写得更细：
- repeat（多个任务撞上、还没有检查）：建任务把它的断言写成机器检查，检查合并后把 check 改成检查的路径。这是最值得做的一类。
- overlap（同一领域规则太多）：找出说同一件事的几条，合并成一条，origin 并到留下的那条，其余退休。
- unshaped（旧写法）：改写成 domain + 一句客观断言 + check 或 judgment；写不成断言、又不是核心体验红线的，直接退休。
- enforced（代码已经在做）：退休，或者改写成那段代码的说明。
- 太大：删掉背景故事，只留做法；说了几件事就拆成几条。
- 没人用：说的事确实不会再发生就退休，否则改对 roles、paths。
退休用 status: retired，正文开头补一句为什么。reason 里写清是规则体检提的、改了什么。回复里只用一句话说合并了几条、退休了几条，不要逐条念。
`)
		fmt.Fprintf(&b, "checkup：%s\n", jsonText(j.Checkup))
	}
	b.WriteString("\n（这一轮只能查看和提规则，不要建任务或改动任何东西。）")
	return b.String()
}

func kindCounts(d *store.RetroDigest) map[string]int {
	out := map[string]int{}
	for _, i := range d.Issues {
		out[i.Kind]++
	}
	return out
}

func day(ms int64) string { return time.UnixMilli(ms).Format("01-02") }
