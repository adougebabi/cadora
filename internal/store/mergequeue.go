package store

import (
	"database/sql"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// ---------- the merge queue repairs its own conflicts ----------
//
// A merge that conflicts used to send the task back to development: a full dev round, a full
// verification, the person's merge click again, and the back of the queue — long enough for the next
// merge to make the fresh resolution stale, so tasks touching the same files kept taking turns failing.
// Now the conflict stays in the merge queue:
//
//  1. the space settles mechanical conflicts by script while merging (rerere, lockfiles, go.sum,
//     insertions on both sides — see space.autoResolve); most conflicts end here;
//  2. what is left goes to a resolve run: a dev bot that takes small tasks (usually the cheapest) merges
//     the target into the task branch and edits out the conflict markers, nothing else;
//  3. if it cannot, the task's own dev bot does it in a dev run (the conflict is its brief).
//
// Then the task is verified again and merges without asking the person a second time (they let it merge
// already). Repairs touching the same files go one at a time, oldest first, and a merge waits for an
// earlier repair it overlaps (flow.Eligible), so a task resolves each conflict once. Repairs count in
// conflict_count, not rework_count, and do not use up the task's run cap. Only after
// MaxConflictRepairs rounds does the person get asked.

// MaxConflictRepairs is how many times the merge queue repairs one task before asking the person.
const MaxConflictRepairs = 5

type repairState struct {
	since int64
	count int
}

func (f *flowTx) repair() repairState {
	var r repairState
	f.tx.QueryRow("SELECT merge_repair_at, conflict_count FROM tasks WHERE id=?", f.t.ID).Scan(&r.since, &r.count)
	return r
}

// repairing: the merge queue is repairing this task (it was let through to merge already).
func (f *flowTx) repairing() bool { return f.repair().since > 0 }

func (f *flowTx) target() string { return firstNonEmpty(f.t.TargetBranch, f.p.TargetBranch) }

// mergeConflict handles an integrate run that left conflicts the script could not settle.
func (f *flowTx) mergeConflict(files []string) error {
	report := fmt.Sprintf("合并到最新的 %s 时有冲突，冲突文件：%s。开工前会先把最新的 %s 合进任务分支，冲突文件里留有冲突标记，直接改文件解决即可。",
		f.target(), strings.Join(files, "、"), f.target())
	ok, err := f.countRepair(report, files)
	if !ok || err != nil {
		return err
	}
	f.tx.Exec("UPDATE tasks SET conflict_files=? WHERE id=?", encodeJSON(files), f.t.ID)
	if f.t.Kind == "knowledge" || !hasResolveBot(f.tx, f.t.ProjectID) {
		// A knowledge task rewrites its files on the latest target; without a bot for small tasks the
		// task's own bot does it.
		return f.repairByDev(report)
	}
	f.tx.Exec("UPDATE tasks SET state='integrating', last_report=?, parked_reason='', updated=? WHERE id=?", report, f.now, f.t.ID)
	if err := queueRepairRun(f.tx, f.now, f.t.ID, "resolve", ""); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: fmt.Sprintf("%s 合并到 %s 时有冲突，我交给 bot 去解决，这不算打回", f.t.ID, f.target()), Detail: "冲突文件：" + strings.Join(files, "、")})
}

// countRepair starts or continues a repair and counts it. At the cap the task stops and the person is
// asked (ok=false): the conflict keeps coming back, which usually means two tasks contradict each other.
func (f *flowTx) countRepair(report string, files []string) (bool, error) {
	return f.countConflict(report, files, true)
}

// countConflict counts a conflict round; repair marks the task as repaired by the merge queue (it merges
// without asking again once fixed), false only counts it (a sync after a push from outside the flow).
func (f *flowTx) countConflict(report string, files []string, repair bool) (bool, error) {
	r := f.repair()
	r.count++
	if r.since == 0 && repair {
		r.since = f.now
	}
	if r.count > MaxConflictRepairs {
		// It no longer holds up the tasks behind it (see situation).
		if _, err := f.tx.Exec("UPDATE tasks SET state='parked', merge_repair_at=0, conflict_count=?, last_report=?, parked_reason=?, updated=? WHERE id=?",
			r.count, report, fmt.Sprintf("合并冲突自动处理了 %d 次仍没合进去", MaxConflictRepairs), f.now, f.t.ID); err != nil {
			return false, err
		}
		if err := f.say("pm", chatLine{Text: fmt.Sprintf("%s 的合并冲突我自动处理了 %d 次还是没合进去，先停下来等你决定", f.t.ID, MaxConflictRepairs), Detail: report}); err != nil {
			return false, err
		}
		what := "合并前检查一直不过"
		if len(files) > 0 {
			what = "冲突文件：" + strings.Join(files, "、")
		}
		return false, f.decision("merge_conflict_cap", fmt.Sprintf("%s %s 合并时的冲突自动处理了 %d 次还是没合进去（%s），可能和别的任务的需求互相矛盾。怎么处理？",
			f.t.ID, f.t.Title, MaxConflictRepairs, what), []model.Option{
			{ID: "retry", Label: "再自动处理一轮", Detail: "从合并重新开始，冲突照常自动解决", Recommended: true},
			{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留"},
		})
	}
	_, err := f.tx.Exec("UPDATE tasks SET merge_repair_at=?, conflict_count=? WHERE id=?", r.since, r.count, f.t.ID)
	return true, err
}

// repairByDev hands the repair to the task's own bot: a dev run (a knowledge run for knowledge tasks)
// on the latest target with the report as its brief. Not a rework: rework_count stays.
func (f *flowTx) repairByDev(report string) error {
	if _, err := f.tx.Exec("UPDATE tasks SET state='ready', last_report=?, parked_reason='', updated=? WHERE id=?", report, f.now, f.t.ID); err != nil {
		return err
	}
	if err := queueRepairRun(f.tx, f.now, f.t.ID, initialRunKind(f.t.Kind), f.t.BotID); err != nil {
		return err
	}
	_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, "pm", "dispatch", map[string]any{"to": f.t.BotID, "taskId": f.t.ID, "title": f.t.Title,
		"note": "合并时发现问题，交回处理（不算打回）：" + truncate(firstLineOf(report), 120), "criteria": len(f.t.Criteria), "rework": true})
	return err
}

// repairFailed: a step of the repair (resolution, verification, pre-merge checks) found the task's
// code at fault after the target moved. It goes to the task's bot and counts as a repair.
func (f *flowTx) repairFailed(report string) error {
	ok, err := f.countRepair(report, nil)
	if !ok || err != nil {
		return err
	}
	return f.repairByDev(report)
}

// finishResolve applies a resolve run's result.
func (f *flowTx) finishResolve(outcome string, r RunResult, botName string) error {
	if outcome == "succeeded" {
		if len(r.BranchFiles) > 0 {
			f.tx.Exec("UPDATE tasks SET changed_files=? WHERE id=?", encodeJSON(r.BranchFiles), f.t.ID)
		}
		line := chatLine{Text: f.t.ID + " 合入最新的 " + f.target() + " 时已经没有冲突了"}
		if len(r.ConflictFiles) > 0 {
			line = chatLine{Text: "我解决了 " + f.t.ID + " 的合并冲突", Detail: "解决的冲突文件：" + strings.Join(r.ConflictFiles, "、")}
		}
		if r.Commits == 0 {
			// Nothing changed since it was verified: straight back to the merge.
			f.tx.Exec("UPDATE tasks SET state='integrating', updated=? WHERE id=?", f.now, f.t.ID)
			if err := queueRun(f.tx, f.now, f.t.ID, "integrate", "", 1); err != nil {
				return err
			}
			line.Text += "，接着合并"
			return f.say(f.by, line)
		}
		f.tx.Exec("UPDATE tasks SET state='verifying', updated=? WHERE id=?", f.now, f.t.ID)
		verifier, err := f.queueVerify()
		if err != nil {
			return err
		}
		line.Text += "，" + at(f.tx, verifier, "交给验收") + " 再验收一遍，通过后自动合并"
		line.Mentions = []string{verifier}
		return f.say(f.by, line)
	}
	// The cheap bot could not (or its engine is out): the task's own bot takes over, not counted again.
	var last string
	f.tx.QueryRow("SELECT last_report FROM tasks WHERE id=?", f.t.ID).Scan(&last)
	if err := f.say(f.by, chatLine{Text: fmt.Sprintf("%s 的合并冲突我没能解决，%s 交回给你处理", f.t.ID, at(f.tx, f.t.BotID, "交回开发 bot")),
		Detail: firstNonEmpty(r.Summary, "原因不明"), Mentions: []string{f.t.BotID}}); err != nil {
		return err
	}
	return f.repairByDev(last)
}

// endRepair: the task merged (or the person took it back).
func endRepair(tx *sql.Tx, taskID string) {
	tx.Exec("UPDATE tasks SET merge_repair_at=0, conflict_files='[]' WHERE id=?", taskID)
}

// queueRepairRun queues a run the merge queue asked for (see runs.repair).
func queueRepairRun(tx *sql.Tx, now int64, taskID, kind, botID string) error {
	if err := queueRun(tx, now, taskID, kind, botID, 1); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE runs SET repair=1 WHERE id=(SELECT id FROM runs WHERE task_id=? AND state='queued' ORDER BY rowid DESC LIMIT 1)", taskID)
	return err
}

// renderResolveBrief is the resolve run's brief: what the task is for, which merged tasks touched the
// same files, and the narrow job. The space adds the list of files with conflict markers.
func renderResolveBrief(tx *sql.Tx, taskID, title, brief string, criteria []model.Criterion, target string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 解决合并冲突：%s %s\n\n", taskID, title)
	fmt.Fprintf(&b, "任务 %s 已经开发完并通过验收，合并到 %s 时和别的任务的改动冲突了。你只做一件事：解决冲突，让两边的改动都保留下来。\n\n", taskID, target)
	b.WriteString("## 这个任务要做的事\n")
	if r := []rune(strings.TrimSpace(brief)); len(r) > 800 {
		b.WriteString(string(r[:800]) + "…\n")
	} else if len(r) > 0 {
		b.WriteString(string(r) + "\n")
	}
	for _, c := range criteria {
		fmt.Fprintf(&b, "- %s：%s\n", c.ID, c.Text)
	}
	b.WriteString("\n")
	var conflicted []string
	var raw, projectID string
	tx.QueryRow("SELECT conflict_files, project_id FROM tasks WHERE id=?", taskID).Scan(&raw, &projectID)
	decodeJSON(raw, &conflicted)
	if others := mergedNeighbours(tx, projectID, taskID, conflicted); len(others) > 0 {
		fmt.Fprintf(&b, "## 最近合进 %s、改到同样文件的任务\n", target)
		for _, o := range others {
			b.WriteString("- " + o + "\n")
		}
		b.WriteString("\n")
	}
	fmt.Fprintf(&b, `## 工作方式
- 只改有冲突标记的文件，只动冲突的部分；不要重构，不要顺手改别的。
- 两边的意图都要保留：%s 上已有的改动不能丢，这个任务的改动接在上面。
- 如果两边在需求上互相矛盾、没法同时成立，不要硬合：保留那处冲突标记，在最后的说明里写清楚矛盾在哪。
- 不要执行 git 命令（merge、rebase、reset、commit、push），结束后执行器会提交。
- 做完用两三句话说明怎么解决的。
`, target)
	return b.String()
}

// mergedNeighbours describes the finished tasks of the project that changed any of files, newest first.
func mergedNeighbours(tx *sql.Tx, projectID, taskID string, files []string) []string {
	if len(files) == 0 {
		return nil
	}
	rows, err := tx.Query("SELECT id, title, brief, changed_files FROM tasks WHERE project_id=? AND id<>? AND state='done' AND changed_files<>'[]' ORDER BY updated DESC LIMIT 50", projectID, taskID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []string
	for rows.Next() && len(out) < 5 {
		var id, title, brief, changed string
		rows.Scan(&id, &title, &brief, &changed)
		var cf []string
		decodeJSON(changed, &cf)
		if !anyShared(cf, files) {
			continue
		}
		line := id + " " + title
		if s := truncate(strings.Join(strings.Fields(brief), " "), 160); s != "" {
			line += "：" + s
		}
		out = append(out, line)
	}
	return out
}

func anyShared(a, b []string) bool {
	for _, x := range a {
		if contains(b, x) {
			return true
		}
	}
	return false
}
