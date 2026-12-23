package store

import (
	"database/sql"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// ---------- the merge queue repairs its own conflicts ----------
//
// A merge that conflicts used to send the task back to development as a rework: a full dev round, a
// full verification, the person's merge click again, and the back of the queue. Now the conflict stays
// in the merge flow (spec cadora/merge-strategy):
//
//  1. the space settles mechanical conflicts by script while merging (rerere, lockfiles, go.sum,
//     insertions on both sides — see space.autoResolve); most conflicts end here;
//  2. what is left goes straight back to the task's own dev bot, with the conflicting files and how to
//     resolve them in its note and brief; its dev run merges the latest target into the task branch
//     first (the sync), so the conflict markers are in the files it edits.
//
// Then the task is verified again and merges without asking the person a second time (they let it merge
// already). While a task is developing, verifying, or repairing a conflict it does not hold the project
// merge lock or occupy the merge queue: other ready tasks merge one at a time without waiting for it.
// Repairs count in conflict_count, not rework_count, and do not use up the task's run cap. After
// MaxConflictRepairs rounds nothing is retried in the background any more: the task stops and PM gets a
// decision card.

// MaxConflictRepairs is how many times one task's conflicts are handed back to its bot before PM is asked.
const MaxConflictRepairs = 3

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

// conflictFiles: the files the task's last sync or merge conflicted on.
func (f *flowTx) conflictFiles() []string {
	var raw string
	var files []string
	f.tx.QueryRow("SELECT conflict_files FROM tasks WHERE id=?", f.t.ID).Scan(&raw)
	decodeJSON(raw, &files)
	return files
}

// listFiles names files for a one-line message: all of them up to max, then how many more.
func listFiles(files []string, max int) string {
	if len(files) <= max {
		return strings.Join(files, "、")
	}
	return fmt.Sprintf("%s 等 %d 个文件", strings.Join(files[:max], "、"), len(files))
}

// conflictReport is the brief for the bot resolving a conflict: the files, the direction, and the tasks
// already merged that touched them.
func (f *flowTx) conflictReport(files []string) string {
	target := f.target()
	var b strings.Builder
	fmt.Fprintf(&b, "合并到最新的 %s 时有冲突，冲突文件：%s。\n", target, strings.Join(files, "、"))
	fmt.Fprintf(&b, "开工前会先把最新的 %s 合进任务分支，这些文件里留有冲突标记（<<<<<<< / ======= / >>>>>>>）。解决方向：保留 %s 上已有的改动，再把这个任务的改动接上去，删掉所有冲突标记；只动冲突的部分，不要顺手重构。", target, target)
	b.WriteString("如果两边在需求上互相矛盾、没法同时成立，不要硬合，在总结里写清楚矛盾在哪。")
	if others := mergedNeighbours(f.tx, f.t.ProjectID, f.t.ID, files); len(others) > 0 {
		fmt.Fprintf(&b, "\n最近合进 %s、改到同样文件的任务：\n", target)
		for _, o := range others {
			b.WriteString("- " + o + "\n")
		}
	}
	return strings.TrimRight(b.String(), "\n")
}

// Sync conflicts and merge repairs share one diagnosis, retry counter and
// handoff. Only repairs of an approved merge keep automatic merge approval.
func (f *flowTx) handBackConflict(report, why string, files []string, repair bool) error {
	return f.s.heal(f.tx, f.now, f.t.ID, why, func(_ *flowTx, d diagnosis) error {
		if !repair {
			f.endSync()
		}
		if files != nil {
			if _, err := f.tx.Exec("UPDATE tasks SET conflict_files=? WHERE id=?", encodeJSON(files), f.t.ID); err != nil {
				return err
			}
			d.detail += "\n冲突文件：" + strings.Join(files, "、")
		}
		if d.blocked {
			return f.stopHealing(d, "上游任务未完成")
		}
		ok, n, err := f.countConflict(report, files, repair)
		if err != nil {
			return err
		}
		if !ok {
			return recordPM(f.tx, f.now, d.run, "合并冲突已达上限，转交决策", d.detail)
		}
		if agentRun(initialRunKind(f.t.Kind)) {
			var enabled bool
			if err := f.tx.QueryRow("SELECT EXISTS(SELECT 1 FROM bots WHERE id=? AND project_id=? AND enabled AND NOT deleted)", f.t.BotID, f.t.ProjectID).Scan(&enabled); err != nil {
				return err
			}
			if !enabled {
				return fmt.Errorf("原开发 bot %s 不可用", f.t.BotID)
			}
		}
		note := fmt.Sprintf("%s，我把 %s 的%s交回给你处理（第 %d/%d 次，不算打回）", at(f.tx, f.t.BotID, "原开发 bot"), f.t.ID, why, n, MaxConflictRepairs)
		if names := strings.Join(files, "、"); short(names) {
			note += "，涉及 " + names
		}
		if err := f.repairByDev(report, note); err != nil {
			return err
		}
		return recordPM(f.tx, f.now, d.run, note, d.detail)
	})
}

// countConflict counts a conflict round; repair marks the task as repaired by the merge queue (it merges
// without asking again once fixed), false only counts it (a sync after a push from outside the flow).
func (f *flowTx) countConflict(report string, files []string, repair bool) (ok bool, n int, err error) {
	r := f.repair()
	r.count++
	if r.since == 0 && repair {
		r.since = f.now
	}
	if r.count <= MaxConflictRepairs {
		_, err := f.tx.Exec("UPDATE tasks SET merge_repair_at=?, conflict_count=? WHERE id=?", r.since, r.count, f.t.ID)
		return true, r.count, err
	}
	tried := r.count - 1
	if len(files) == 0 {
		files = f.conflictFiles()
	}
	what := "冲突文件：未知"
	if len(files) > 0 {
		what = "冲突文件：" + strings.Join(files, "、")
	}
	basis := fmt.Sprintf("判定依据：任务的冲突处理计数 conflict_count=%d，上限 %d 次（交回 %s 处理 %d 次后仍没合进 %s）\n%s\n最近一次：%s",
		tried, MaxConflictRepairs, firstNonEmpty(botName(f.tx, f.t.BotID), "开发 bot"), tried, f.target(), what, truncate(firstLineOf(report), 200))
	// It no longer holds up the tasks behind it (see situation).
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', merge_repair_at=0, conflict_count=?, last_report=?, parked_reason=?, updated=? WHERE id=?",
		tried, report, fmt.Sprintf("合并冲突已自动处理 %d 次（上限 %d 次），等你决定", tried, MaxConflictRepairs), f.now, f.t.ID); err != nil {
		return false, tried, err
	}
	if ok, err := f.triageEngineering("merge_conflict_cap", basis); err != nil || ok {
		return false, tried, err // PM looks first (triage.go)
	}
	return false, tried, f.conflictCapCard(tried, files, report)
}

// conflictCapCard asks him what to do with a task whose conflicts were handed back MaxConflictRepairs times.
func (f *flowTx) conflictCapCard(tried int, files []string, report string) error {
	what := "冲突文件：未知"
	if len(files) > 0 {
		what = "冲突文件：" + strings.Join(files, "、")
	}
	basis := fmt.Sprintf("判定依据：任务的冲突处理计数 conflict_count=%d，上限 %d 次（交回 %s 处理 %d 次后仍没合进 %s）\n%s\n最近一次：%s",
		tried, MaxConflictRepairs, firstNonEmpty(botName(f.tx, f.t.BotID), "开发 bot"), tried, f.target(), what, truncate(firstLineOf(report), 200))
	text := fmt.Sprintf("%s 还没合进去，我看了冲突记录，交回处理了 %d 次仍有冲突，已到 %d 次上限，建议核对改动后再试一轮。", f.t.ID, tried, MaxConflictRepairs)
	question := fmt.Sprintf("%s 的冲突已经处理了 %d 次，还要再试一轮吗？", f.t.ID, tried)
	if len(files) > 0 {
		question = fmt.Sprintf("%s 在 %s 的冲突已经处理了 %d 次，还要再试一轮吗？", f.t.ID, truncate(files[0], 48), tried)
	}
	return f.escalate("merge_conflict_cap", text, basis, question, []model.Option{
		{ID: "retry", Label: "交回开发再解一轮", Detail: fmt.Sprintf("重新合并最新的 %s，冲突交回 %s 处理，最多再试 %d 次", f.target(), firstNonEmpty(botName(f.tx, f.t.BotID), "开发 bot"), MaxConflictRepairs), Recommended: true},
		{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留，可以手动解决后再合"},
	})
}

// repairByDev hands the repair to the task's own bot: a dev run (a knowledge run for knowledge tasks)
// on the latest target with the report as its brief, and PM's note @ the bot in the group. Not a rework:
// rework_count stays.
func (f *flowTx) repairByDev(report, note string) error {
	if _, err := f.tx.Exec("UPDATE tasks SET state='ready', last_report=?, parked_reason='', updated=? WHERE id=?", report, f.now, f.t.ID); err != nil {
		return err
	}
	if err := queueRepairRun(f.tx, f.now, f.t.ID, initialRunKind(f.t.Kind), f.t.BotID); err != nil {
		return err
	}
	_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, "pm", "dispatch", map[string]any{"to": f.t.BotID, "taskId": f.t.ID, "title": f.t.Title,
		"text": note, "note": note, "detail": report, "criteria": len(f.t.Criteria), "rework": true})
	return err
}

// repairFailed: a step of the repair (resolution, verification, pre-merge checks) found the task's
// code at fault after the target moved. It goes to the task's bot and counts as a repair.
func (f *flowTx) repairFailed(report string) error {
	return f.handBackConflict(report, "合并检查问题", nil, true)
}

// finishResolve applies a resolve run's result.
func (f *flowTx) finishResolve(outcome string, r RunResult, botName string) error {
	if outcome == "succeeded" {
		if len(r.BranchFiles) > 0 {
			f.tx.Exec("UPDATE tasks SET changed_files=? WHERE id=?", encodeJSON(r.BranchFiles), f.t.ID)
		}
		line := chatLine{Text: f.t.ID + " 合入最新的 " + f.target() + " 没冲突"}
		if len(r.ConflictFiles) > 0 {
			line = chatLine{Text: "我把 " + f.t.ID + " 的合并冲突解掉了", Detail: "解决的冲突文件：" + strings.Join(r.ConflictFiles, "、")}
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
	if err := f.say(f.by, chatLine{Text: fmt.Sprintf("%s 冲突有点复杂我没解掉，%s 得你这边处理下", f.t.ID, at(f.tx, f.t.BotID, "交回开发 bot")),
		Detail: firstNonEmpty(r.Summary, "原因不明"), Mentions: []string{f.t.BotID}}); err != nil {
		return err
	}
	return f.repairByDev(last, "合并冲突交回你处理（不算打回）："+truncate(firstLineOf(last), 160))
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
