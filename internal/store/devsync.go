package store

import (
	"database/sql"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// ---------- pushes to the target branch from outside the task flow ----------
//
// Someone (usually the person) sometimes pushes to the target branch (dev) by hand. Tasks waiting for
// their merge then fall behind it, and a protected branch refuses them until they catch up. So the spaces
// look at the target branch's head now and then (see TargetWatch) and report it; a head the control plane
// does not know — not one the flow merged, not one already seen — is a push from outside the flow:
//
//  1. every task of the project that is not merged yet and sits waiting with a pushed branch gets one sync
//     run: the latest target is merged into its branch (mechanical conflicts settled by script) and pushed;
//  2. the task is verified again; passing, it goes back to where it was (waiting for the person's merge,
//     or merged straight away with auto-merge on);
//  3. a conflict the script could not settle, or checks that fail after the sync, go back to the task's
//     own dev bot like a merge conflict does — never retried in place; after MaxConflictRepairs rounds
//     the person decides.
//
// A head is handled once: it joins the project's known heads (projects.target_heads) when it is first
// reported, so the same batch of commits never triggers a second round however many spaces report it.

// TargetWatch is a project whose target branch head a space should report (HelloReply.Targets).
type TargetWatch struct {
	ProjectID string `json:"projectId"`
	Repo      string `json:"repo"`
	Target    string `json:"target"`
	WatchMain bool   `json:"watchMain,omitempty"`
	MainSeen  string `json:"mainSeen,omitempty"`
}

// knownHeads is how many target heads a project remembers. Older ones only matter for a report that
// was on its way for a long time, which a short list already covers.
const knownHeads = 50

// syncStates are the task states a sync can start from: done developing and verifying, branch pushed,
// nothing running — waiting for the person's merge click.
var syncStates = []string{"awaiting_merge"}

// targetWatches lists the projects this space can see (the ones it works for).
func targetWatches(tx *sql.Tx, spaceID string) []TargetWatch {
	rows, err := tx.Query("SELECT id, repo, target_branch, settings, CASE WHEN hotfix_until=0 THEN hotfix_main ELSE '' END FROM projects WHERE repo<>'' AND target_branch<>''")
	if err != nil {
		return nil
	}
	type proj struct {
		w  TargetWatch
		st model.ProjectSettings
	}
	var all []proj
	for rows.Next() {
		var p proj
		var settings string
		rows.Scan(&p.w.ProjectID, &p.w.Repo, &p.w.Target, &settings, &p.w.MainSeen)
		decodeJSON(settings, &p.st)
		all = append(all, p)
	}
	rows.Close()
	out := []TargetWatch{}
	for _, p := range all {
		if contains(projectSpaces(tx, p.w.ProjectID, p.st), spaceID) {
			p.w.WatchMain = p.w.Target == "dev" && spaceAllowed(tx, p.w.ProjectID, spaceID, "integrate", p.st)
			out = append(out, p.w)
		}
	}
	return out
}

// rememberHead adds sha to the project's known target heads.
func rememberHead(tx *sql.Tx, projectID, sha string) {
	if sha == "" {
		return
	}
	var raw string
	tx.QueryRow("SELECT target_heads FROM projects WHERE id=?", projectID).Scan(&raw)
	var heads []string
	decodeJSON(raw, &heads)
	out := []string{sha}
	for _, h := range heads {
		if h != sha && len(out) < knownHeads {
			out = append(out, h)
		}
	}
	tx.Exec("UPDATE projects SET target_heads=? WHERE id=?", encodeJSON(out), projectID)
}

// ReportTargetHeads takes what a space saw: project → the head of its target branch. A head the flow
// does not know starts one sync of every waiting task (see above).
func (s *Store) ReportTargetHeads(spaceID string, heads map[string]string) error {
	if len(heads) == 0 {
		return nil
	}
	return s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
		now := s.now()
		for projectID, sha := range heads {
			sha = strings.TrimSpace(sha)
			if sha == "" {
				continue
			}
			var raw string
			var st model.ProjectSettings
			var settings string
			if err := tx.QueryRow("SELECT target_heads, settings FROM projects WHERE id=?", projectID).Scan(&raw, &settings); err != nil {
				continue // not a project (any more)
			}
			decodeJSON(settings, &st)
			if !contains(projectSpaces(tx, projectID, st), spaceID) {
				continue
			}
			var known []string
			decodeJSON(raw, &known)
			if contains(known, sha) {
				continue // merged by the flow, or seen and handled already
			}
			var merging int
			tx.QueryRow(`SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
				WHERE t.project_id=? AND r.kind='integrate' AND r.state='running'`, projectID).Scan(&merging)
			if merging > 0 {
				// It may be the flow's own merge, not reported yet: the next report decides.
				continue
			}
			rememberHead(tx, projectID, sha)
			if len(known) == 0 {
				continue // the first head seen for the project: nothing to compare it with
			}
			if err := s.syncWaiting(tx, now, projectID, sha); err != nil {
				return err
			}
		}
		return nil
	})
}

// syncWaiting queues one sync run for each task of the project waiting with a branch to merge.
func (s *Store) syncWaiting(tx *sql.Tx, now int64, projectID, sha string) error {
	rows, err := tx.Query(`SELECT t.id FROM tasks t
		WHERE t.project_id=? AND t.state IN ('`+strings.Join(syncStates, "','")+`') AND t.branch<>''
		AND t.kind NOT IN ('parent','design','knowledge','investigate') AND t.dev_sync<>?
		AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('queued','running'))
		ORDER BY t.queue_pos, t.id`, projectID, sha)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	if len(ids) == 0 {
		return nil
	}
	for _, id := range ids {
		if _, err := tx.Exec("UPDATE tasks SET state='verifying', dev_sync=?, parked_reason='', updated=? WHERE id=?", sha, now, id); err != nil {
			return err
		}
		if err := queueRun(tx, now, id, "sync", "", 1); err != nil {
			return err
		}
	}
	p, err := projectTx(tx, projectID)
	if err != nil {
		return err
	}
	ref := map[string]any{"kind": "commit", "id": shortSHA(sha), "sha": sha}
	if url := CommitWebURL(p.Repo, sha); url != "" {
		ref["url"] = url
	}
	return say(tx, now, projectID, "pm", chatLine{
		TaskID: ids[0],
		Text: fmt.Sprintf("有人在任务流程外推送了 %s（%s），我让还没合并的 %s 各同步一次最新的 %s 并重跑检查",
			p.TargetBranch, shortSHA(sha), strings.Join(ids, "、"), p.TargetBranch),
		Detail: "同一批提交只同步这一次；同步有冲突或检查不过的任务会交回原开发 bot 处理。",
		Refs:   []map[string]any{ref},
	})
}

// syncing: the task is being brought up to date after a push from outside the flow.
func (f *flowTx) syncing() bool {
	var sha string
	f.tx.QueryRow("SELECT dev_sync FROM tasks WHERE id=?", f.t.ID).Scan(&sha)
	return sha != ""
}

func (f *flowTx) endSync() { f.tx.Exec("UPDATE tasks SET dev_sync='' WHERE id=?", f.t.ID) }

// finishSync applies a sync run's result.
func (f *flowTx) finishSync(outcome string, r RunResult, summary string) error {
	target := f.target()
	switch {
	case r.NoBranch:
		f.endSync()
		return f.backToDev(summary, "precheck")
	case r.Conflict:
		report := fmt.Sprintf("有人在任务流程外推送了 %s，同步最新的 %s 时有冲突，冲突文件：%s。开工前会先把最新的 %s 合进任务分支，冲突文件里留有冲突标记，直接改文件解决即可。",
			target, target, strings.Join(r.ConflictFiles, "、"), target)
		f.tx.Exec("UPDATE tasks SET conflict_files=? WHERE id=?", encodeJSON(r.ConflictFiles), f.t.ID)
		return f.syncHandBack(report, "同步最新的 "+target+" 时有冲突", "冲突文件："+strings.Join(r.ConflictFiles, "、"), r.ConflictFiles)
	case outcome != "succeeded":
		// Not the code's fault (a push refused, the remote away): no retry here — the merge brings the
		// branch up to date anyway.
		f.endSync()
		f.tx.Exec("UPDATE tasks SET state='awaiting_merge', updated=? WHERE id=?", f.now, f.t.ID)
		return f.say("pm", chatLine{Text: fmt.Sprintf("%s 这次没同步成功，先放回等合并，合并时会再合入最新的 %s", f.t.ID, target), Detail: summary})
	}
	if len(r.BranchFiles) > 0 {
		f.tx.Exec("UPDATE tasks SET changed_files=? WHERE id=?", encodeJSON(r.BranchFiles), f.t.ID)
	}
	if r.Commits == 0 {
		// It had the latest target already.
		f.endSync()
		_, err := f.tx.Exec("UPDATE tasks SET state='awaiting_merge', updated=? WHERE id=?", f.now, f.t.ID)
		return err
	}
	verifier, err := f.queueVerify()
	if err != nil {
		return err
	}
	f.tx.Exec("UPDATE tasks SET state='verifying', updated=? WHERE id=?", f.now, f.t.ID)
	line := chatLine{Text: fmt.Sprintf("我把最新的 %s 合进了 %s，%s 重跑一遍检查", target, f.t.ID, at(f.tx, verifier, "交给验收")), Mentions: []string{verifier}}
	if len(r.AutoResolved) > 0 {
		line.Detail = "自动解决的冲突文件：" + strings.Join(r.AutoResolved, "、")
	}
	return f.say("pm", line)
}

// syncHandBack: the sync found a conflict, or the checks failed after it. The task's own dev bot takes
// it (not a rework, not retried in place); counted like merge-conflict repairs, so past the cap the person
// decides. It goes back to the person's merge click afterwards, as before the push.
func (f *flowTx) syncHandBack(report, why, detail string, files []string) error {
	f.endSync()
	ok, n, err := f.countConflict(report, files, false)
	if !ok || err != nil {
		return err
	}
	if err := f.say("pm", chatLine{Text: fmt.Sprintf("%s %s，%s 交回给你处理", f.t.ID, why, at(f.tx, f.t.BotID, "交回开发 bot")),
		Detail: detail, Mentions: []string{f.t.BotID}}); err != nil {
		return err
	}
	note := fmt.Sprintf("%s（自动处理第 %d/%d 次，不算打回）：%s", why, n, MaxConflictRepairs, truncate(firstNonEmpty(detail, firstLineOf(report)), 160))
	if len(files) > 0 {
		note = fmt.Sprintf("%s（自动处理第 %d/%d 次），冲突文件：%s。先合入最新的 %s，保留它上面的改动再接上这个任务的改动，删掉冲突标记，不算打回",
			why, n, MaxConflictRepairs, listFiles(files, 8), f.target())
	}
	return f.repairByDev(report, note)
}
