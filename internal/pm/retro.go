package pm

import (
	"context"
	"fmt"
	"strings"
	"time"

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
		if j.Kind == store.RetroWeekly && len(j.Digest.Issues) == 0 && len(j.Rules) == 0 {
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
	reply, reasoning, err := a.lookTurn(ctx, j.ProjectID, conv, retroNote(j), retroTools)
	if err == nil && reply != "" {
		text, detail := store.FormatPMText(reply, "")
		body := map[string]any{"text": text}
		saveReasoning(body, a.Provider.Name(), reasoning)
		if detail != "" {
			body["detail"] = detail
		}
		_, err = a.Store.PostMessage(conv, "pm", "text", body)
	}
	if j.Kind == store.RetroHotspotRun {
		// The hold needs a way out even when the write-up failed: the card names the target on its own.
		if _, derr := a.Store.OpenRetroDecision(j); derr != nil && err == nil {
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
	}
	fmt.Fprintf(&b, "\ndigest：%s\n", jsonText(j.Digest))
	if j.Previous != nil {
		fmt.Fprintf(&b, "\nprevious：%s\n", jsonText(map[string]any{"totals": j.Previous.Totals, "kinds": kindCounts(j.Previous)}))
	}
	if len(j.Rules) > 0 {
		fmt.Fprintf(&b, "\nrules：%s\n", jsonText(j.Rules))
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
