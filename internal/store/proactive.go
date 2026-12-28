package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"cadora/internal/brand"
	"cadora/internal/model"
)

// Proactive PM progress updates (T-157 C1/C2):
//   - C1: when a batch of tasks (a parent container's sub-tasks, or a standalone wave of 2+ tasks
//     draining the queue) is completely merged, PM proactively posts a short first-person update.
//   - C2: when a project's queue gets stuck (stalled runs or queued tasks all blocked with 0 running)
//     or recovers from being stuck, PM proactively posts a short first-person update stating where it
//     is stuck and what happens next, deduplicated by fingerprint in pm_state.

var depTaskIDRE = regexp.MustCompile(`\bT-\d+\b`)

// postPMProactive posts a short first-person PM update to the project group chat and PM chat. It is
// informational: when PM's previous update in that chat came less than ProactiveMergeWindow ago and
// nothing was said since, it is folded into that one instead of adding another bubble.
// insertMessage automatically runs formatPMBody to enforce C3/C4.
func postPMProactive(tx *sql.Tx, now int64, projectID, text, detail, taskID string) error {
	return postProactive(tx, now, projectID, chatLine{Text: text, Detail: detail, TaskID: taskID}, true)
}

// postPMAlert is a proactive update that needs the person (the queue stopped, a decision to make): it
// always gets its own message, so it is never hidden inside an earlier one.
func postPMAlert(tx *sql.Tx, now int64, projectID string, line chatLine) error {
	return postProactive(tx, now, projectID, line, false)
}

func postProactive(tx *sql.Tx, now int64, projectID string, line chatLine, merge bool) error {
	body := line.body(tx, projectID)
	markProactive(body, merge)
	merged, err := mergeProactive(tx, now, "group:"+projectID, "event", body, merge)
	if err != nil {
		return err
	}
	if !merged {
		if _, err := insertMessage(tx, now, "group:"+projectID, "pm", "event", body); err != nil {
			return err
		}
	}
	return mirrorPMLine(tx, now, projectID, line, merge)
}

// ProactiveMergeWindow is how close two of PM's proactive updates must be to share one message.
const ProactiveMergeWindow = 10 * time.Minute

// proactiveMergeMax caps how many updates one message absorbs, so a busy stretch still shows progress.
const proactiveMergeMax = 5

// proactiveKey marks a message PM's flow posted on its own (not a reply); only those absorb later ones.
const proactiveKey = "proactive"

// alertKey marks a proactive message that needs the person; nothing is folded into it.
const alertKey = "alert"

func markProactive(body map[string]any, informational bool) {
	body[proactiveKey] = true
	if !informational {
		body[alertKey] = true
	}
}

// mergeProactive folds an informational update into the conversation's last message when that is PM's
// own proactive update of the same kind, recent, and not a card. The newest sentence becomes the
// headline; the earlier ones move under it, newest first. It reports whether it merged.
func mergeProactive(tx *sql.Tx, now int64, conv, kind string, body map[string]any, merge bool) (bool, error) {
	if !merge {
		return false, nil
	}
	var id, author, lastKind, raw string
	var at int64
	err := tx.QueryRow("SELECT id,author,kind,at,body FROM messages WHERE conversation_id=? ORDER BY at DESC, seq DESC LIMIT 1", conv).Scan(&id, &author, &lastKind, &at, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var old map[string]any
	if author != "pm" || lastKind != kind || now-at > ProactiveMergeWindow.Milliseconds() || json.Unmarshal([]byte(raw), &old) != nil {
		return false, nil
	}
	// Only informational updates absorb later ones: an alert (and its recovery line) each stay visible.
	if p, _ := old[proactiveKey].(bool); !p || old[alertKey] != nil || old["decisionId"] != nil || old["quota"] != nil {
		return false, nil
	}
	var earlier []string
	if e, ok := old["earlier"].([]any); ok {
		for _, x := range e {
			if s, ok := x.(string); ok {
				earlier = append(earlier, s)
			}
		}
	}
	if len(earlier)+1 >= proactiveMergeMax {
		return false, nil
	}
	prev, _ := old["text"].(string)
	if d, _ := old["detail"].(string); d != "" && len(earlier) == 0 {
		prev += "\n" + d // the first message's own detail (e.g. the merged tasks) stays readable
	}
	earlier = append([]string{prev}, earlier...)
	merged := map[string]any{}
	for k, v := range body {
		merged[k] = v
	}
	for _, k := range []string{systemNoticeKey} {
		if v, ok := old[k]; ok {
			merged[k] = v
		}
	}
	merged["earlier"] = earlier
	detail, _ := body["detail"].(string)
	parts := []string{}
	if detail != "" {
		parts = append(parts, detail)
	}
	parts = append(parts, "刚才还说过：\n"+strings.Join(earlier, "\n\n"))
	merged["detail"] = strings.Join(parts, "\n\n")
	addStatusUpdate(conv, "pm", kind, merged)
	formatPMBody("pm", kind, merged)
	scopeBody(tx, conv, "pm", merged)
	_, err = tx.Exec("UPDATE messages SET body=?, at=? WHERE id=?", encodeJSON(merged), now, id)
	return err == nil, err
}

// systemNoticeKey marks a PM-chat message the flow wrote on its own (queue stuck/recovered, merged):
// shown to the person like any PM line, but kept out of PM's conversation window and summary.
const systemNoticeKey = "system"

// notSystemNotice is the SQL condition for a message that is not a system notice.
const notSystemNotice = "json_extract(body,'$.system') IS NULL"

// IsSystemNotice reports whether m is a status line the flow posted in PM chat by itself.
func IsSystemNotice(m model.Message) bool {
	v, _ := m.Body[systemNoticeKey].(bool)
	return v
}

// mirrorPM posts a proactive line in PM chat only, as its own message.
func mirrorPM(tx *sql.Tx, now int64, projectID string, line chatLine) error {
	return mirrorPMLine(tx, now, projectID, line, false)
}

func mirrorPMLine(tx *sql.Tx, now int64, projectID string, line chatLine, merge bool) error {
	body := line.body(tx, projectID)
	body[systemNoticeKey] = true
	markProactive(body, merge)
	if merged, err := mergeProactive(tx, now, "pm:"+projectID, "text", body, merge); err != nil || merged {
		return err
	}
	_, err := insertMessage(tx, now, "pm:"+projectID, "pm", "text", body)
	return err
}

// announceBatchMerged checks whether the merge of task t just completed a batch of tasks and, if so,
// posts a short proactive first-person progress update. Reports whether a batch message was posted.
func announceBatchMerged(tx *sql.Tx, now int64, t *model.Task, prevParentKind, prevParentState string) (bool, error) {
	// Case 1: a parent container just transitioned to done because all its sub-tasks are merged.
	if t.ParentID != "" && prevParentKind == "parent" && prevParentState != "done" {
		var parentTitle, parentState string
		if err := tx.QueryRow("SELECT title, state FROM tasks WHERE id=?", t.ParentID).Scan(&parentTitle, &parentState); err != nil {
			return false, err
		}
		if parentState == "done" {
			rows, err := tx.Query("SELECT id, title FROM tasks WHERE parent_id=? AND state='done' ORDER BY id", t.ParentID)
			if err != nil {
				return false, err
			}
			var lines []string
			for rows.Next() {
				var id, title string
				rows.Scan(&id, &title)
				lines = append(lines, fmt.Sprintf("- %s %s", id, title))
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return false, err
			}
			text := fmt.Sprintf("「%s」（%s）这批 %d 个任务我都合并完了，这批需求全部收尾。", parentTitle, t.ParentID, len(lines))
			detail := ""
			if len(lines) > 0 {
				detail = "这批已合并的任务：\n" + strings.Join(lines, "\n")
			}
			if err := postPMProactive(tx, now, t.ProjectID, text, detail, t.ParentID); err != nil {
				return false, err
			}
			var open int
			tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE project_id=? AND kind<>'parent' AND state NOT IN ('done','canceled')", t.ProjectID).Scan(&open)
			if open == 0 {
				if err := setBatchReportedAt(tx, t.ProjectID, now); err != nil {
					return false, err
				}
			}
			return true, nil
		}
	}

	// Case 2: a wave of 2+ standalone tasks all finished merging and no open tasks remain.
	var open int
	if err := tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE project_id=? AND kind<>'parent' AND state NOT IN ('done','canceled')", t.ProjectID).Scan(&open); err != nil {
		return false, err
	}
	if open > 0 {
		return false, nil
	}
	var lastAt int64
	_ = tx.QueryRow("SELECT batch_reported_at FROM pm_state WHERE project_id=?", t.ProjectID).Scan(&lastAt)
	rows, err := tx.Query(`SELECT id, title FROM tasks
		WHERE project_id=? AND kind<>'parent' AND parent_id='' AND state='done' AND updated>?
		ORDER BY id`, t.ProjectID, lastAt)
	if err != nil {
		return false, err
	}
	var lines []string
	for rows.Next() {
		var id, title string
		rows.Scan(&id, &title)
		lines = append(lines, fmt.Sprintf("- %s %s", id, title))
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return false, err
	}
	if len(lines) < 2 {
		return false, nil
	}
	text := fmt.Sprintf("手头这批 %d 个任务我都合并完了，队列现在空了，有新需求随时说。", len(lines))
	detail := "这批已合并的任务：\n" + strings.Join(lines, "\n")
	if err := postPMProactive(tx, now, t.ProjectID, text, detail, ""); err != nil {
		return false, err
	}
	if err := setBatchReportedAt(tx, t.ProjectID, now); err != nil {
		return false, err
	}
	return true, nil
}

func setBatchReportedAt(tx *sql.Tx, projectID string, now int64) error {
	_, err := tx.Exec(`INSERT INTO pm_state(project_id, batch_reported_at, updated) VALUES(?,?,?)
		ON CONFLICT(project_id) DO UPDATE SET batch_reported_at=excluded.batch_reported_at, updated=excluded.updated`,
		projectID, now, now)
	return err
}

// queueStuck describes a detected queue stall for one project (Key == "" when the queue is healthy).
type queueStuck struct {
	key     string
	text    string
	detail  string
	taskID  string
	summary string
	choices []model.Option
}

// ReportQueueProgress inspects every project's queue and proactively posts a short PM message
// whenever a project transitions into a stuck state or recovers from one. Deduplicated by fingerprint.
func (s *Store) ReportQueueProgress() error {
	rows, err := s.ReadDB(context.Background(), "sweep.queue_progress", "").query("SELECT id FROM projects WHERE " + realProject + " ORDER BY id")
	if err != nil {
		return err
	}
	var projects []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		projects = append(projects, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, pid := range projects {
		if err := s.reportProjectQueueProgress(pid); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) reportProjectQueueProgress(projectID string) error {
	// A dependency that names no task can never be met: fix it before judging the queue.
	if _, err := s.RepairDanglingDeps(projectID); err != nil {
		return err
	}
	st, err := s.Status(projectID)
	if err != nil {
		return err
	}
	stuck, healthyRunning, readyQueued := s.inspectQueueProgress(projectID, st)
	return s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		// Report individual waits even when another task is making progress.
		// A project-wide stall shares the lead task's group message.
		now := s.now()
		var oldKey string
		err := tx.QueryRow("SELECT queue_stuck_key FROM pm_state WHERE project_id=?", projectID).Scan(&oldKey)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		snapshot := s.waitReasonsTx(tx, projectID)
		// A quota stop may have parked the last task, leaving no queued row.
		// Enrich the bot's existing notice instead of adding another group bubble.
		if stuck.key == "" && len(healthyRunning) == 0 && len(snapshot.reasons) == 0 {
			var n waitNotice
			err := tx.QueryRow(`SELECT r.task_id,w.cause,json_extract(m.body,'$.text'),t.parked_reason
 FROM tasks t JOIN runs r ON r.task_id=t.id JOIN task_waits w ON w.task_id=t.id
 JOIN messages m ON m.id=w.message_id
 WHERE t.project_id=? AND t.state='parked' AND w.cause LIKE 'limit:%'
 AND `+quotaWaitingRun+` AND NOT EXISTS(SELECT 1 FROM runs newer WHERE newer.task_id=t.id AND newer.rowid>r.rowid)
 ORDER BY r.rowid DESC,m.seq DESC LIMIT 1`, projectID).Scan(&n.line.TaskID, &n.cause, &n.line.Text, &n.line.Detail)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if err == nil {
				if oldKey == n.cause {
					return nil
				}
				stuck = queueStuck{key: n.cause, taskID: n.line.TaskID, detail: n.line.Detail}
				snapshot.reasons[n.line.TaskID] = n.line.Detail
				snapshot.notices = append(snapshot.notices, n)
			}
		}
		for _, n := range snapshot.notices {
			if n.line.TaskID == stuck.taskID && strings.HasPrefix(n.cause, "limit:") {
				stuck.key = n.cause
				stuck.summary = strings.Split(n.line.Text, "，需要你运行")[0]
				stuck.summary = strings.TrimPrefix(stuck.summary, "我这边派工停了，原因是")
			}
		}
		if stuck.key != "" {
			if !strings.HasPrefix(stuck.key, "stalled:") && !strings.HasPrefix(stuck.key, "dispatch:") && (snapshot.reasons[stuck.taskID] == "" || snapshot.reasons[stuck.taskID] == "马上开始") {
				return nil
			}
			if err := stuck.explainStop(tx, projectID, st, snapshot); err != nil {
				return err
			}
		}
		// Also pick up existing queues on the first patrol after migration.
		if _, err := checkDependencyChanges(tx, now); err != nil {
			return err
		}
		covered, err := snapshot.graph.announced(tx, projectID)
		if err != nil {
			return err
		}
		if stuck.key != "" && stuck.key != oldKey && !covered[stuck.taskID] {
			d, err := s.diagnose(tx, stuck.taskID)
			if err != nil {
				d.detail += "\n日志读取失败：" + err.Error()
			}
			stuck.detail += "\n" + d.detail
			if err := recordPM(tx, now, d.run, stuck.text, stuck.detail); err != nil {
				return err
			}
		}
		shared := false
		for _, n := range snapshot.notices {
			if covered[n.line.TaskID] || (strings.HasPrefix(n.cause, "limit:") && n.cause == stuck.key && n.line.TaskID != stuck.taskID) {
				continue
			}
			if n.line.TaskID == stuck.taskID {
				shared = true
				n.line.Text = stuck.text
				if stuck.key == oldKey {
					continue
				}
				n.line.Detail = stuck.detail
			}
			if err := n.post(tx, now, projectID, "pm"); err != nil {
				return err
			}
		}
		if covered[stuck.taskID] {
			return nil
		}
		if stuck.key == oldKey {
			return nil
		}
		if oldKey != "" {
			if _, err := resolveProblem(tx, projectID, "queue:"+oldKey); err != nil {
				return err
			}
		}
		if stuck.key != "" {
			if _, err := tx.Exec(`INSERT INTO pm_state(project_id, queue_stuck_key, queue_stuck_summary, updated) VALUES(?,?,?,?)
				ON CONFLICT(project_id) DO UPDATE SET queue_stuck_key=excluded.queue_stuck_key, queue_stuck_summary=excluded.queue_stuck_summary, updated=excluded.updated`,
				projectID, stuck.key, stuck.summary, now); err != nil {
				return err
			}
			line := chatLine{Text: stuck.text, Detail: stuck.detail, TaskID: stuck.taskID}
			if shared {
				// The wait notice already owns the group message.
				if err := mirrorPM(tx, now, projectID, line); err != nil || len(stuck.choices) == 0 {
					return err
				}
				d := model.Decision{ProjectID: projectID, TaskID: stuck.taskID, Kind: "pm",
					Question: stuck.taskID + " 接下来怎么安排？", Options: stuck.choices, CreatedAt: now}
				return insertDecision(tx, &d, "queue:"+stuck.key)
			}
			if len(stuck.choices) > 0 {
				return reportProblem(tx, now, projectID, "queue:"+stuck.key, line, "pm", stuck.taskID+" 接下来怎么安排？", stuck.choices)
			}
			return postPMAlert(tx, now, projectID, chatLine{Text: stuck.text, Detail: stuck.detail, TaskID: stuck.taskID})
		}
		// Recovered from a previously reported stuck state.
		if _, err := tx.Exec(`INSERT INTO pm_state(project_id, queue_stuck_key, queue_stuck_summary, updated) VALUES(?,?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET queue_stuck_key='', queue_stuck_summary='', updated=excluded.updated`,
			projectID, "", "", now); err != nil {
			return err
		}
		text, leadTask := recoverySentence(healthyRunning, readyQueued)
		return postPMProactive(tx, now, projectID, text, "", leadTask)
	})
}

// Use a project-level cause so changing the lead task does not repeat the alert.
func (stuck *queueStuck) explainStop(tx *sql.Tx, projectID string, st *ProjectStatus, snapshot waitSnapshot) error {
	command := brand.Binary + " project status " + projectID
	next := "查看阻塞项并处理"
	switch {
	case strings.HasPrefix(stuck.key, "dispatch:"):
		stuck.summary = "派工异常，空间领活持续失败，不是引擎限额"
		next = "检查派工接口"
	case strings.HasPrefix(stuck.key, "stalled:"):
		stuck.summary = "队列卡在 " + stuck.taskID + "，超时后我会重新排队"
		next = "核对运行状态"
	case strings.HasPrefix(stuck.key, "space:"):
		var space string
		if len(st.Spaces) == 0 {
			stuck.key = "unassigned"
			stuck.summary = "项目未分配空间"
			if tx.QueryRow("SELECT id FROM spaces WHERE state='online' ORDER BY id LIMIT 1").Scan(&space) == nil {
				command = brand.Binary + " project assign " + projectID + " " + space
				next = "分配空间"
			} else {
				command = brand.Binary + " space run"
				next = "启动已接入的空间并分配给项目"
			}
		} else {
			command = brand.Binary + " space run"
			next = "在空间主机上启动工作进程"
		}
	case strings.HasPrefix(stuck.key, "no_bot:"):
		var kind string
		if err := tx.QueryRow("SELECT kind FROM runs WHERE task_id=? AND state='queued' LIMIT 1", stuck.taskID).Scan(&kind); err != nil {
			return err
		}
		stuck.key = "no_bot:" + runRole(kind) + ":" + snapshot.reasons[stuck.taskID]
		if agentRun(kind) && !taskPinned(tx, stuck.taskID) && strings.Contains(snapshot.reasons[stuck.taskID], "没有接") {
			var key string
			err := tx.QueryRow(`SELECT CASE e.engine WHEN 'Codex' THEN 'codex' WHEN 'Claude Code' THEN 'claude' END
 FROM engine_accounts e JOIN space_assignments a ON a.space_id=e.space_id JOIN spaces sp ON sp.id=a.space_id
 WHERE a.project_id=? AND e.state='ok' AND sp.state='online' AND e.engine IN ('Codex','Claude Code')
 ORDER BY e.engine='Codex' DESC LIMIT 1`, projectID).Scan(&key)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if key != "" {
				command = fmt.Sprintf("%s bot add %s --role %s --engine %s --name %s-%s", brand.Binary, projectID, runRole(kind), key, runRole(kind), key)
				next = "补一个能接这个难度的 bot"
			}
		} else {
			next = "核对指定引擎和可用空间"
		}
	case strings.HasPrefix(stuck.key, "budget:"):
		command = brand.Binary + " usage --project " + projectID
		next = "核对用量后调整每日预算"
	case strings.HasPrefix(stuck.key, "wip_cap:"):
		stuck.summary = fmt.Sprintf("已到待处理上限（%d 件）", st.WaitingOnPerson.Count)
		next = "查看待处理项，处理完我就继续"
	case strings.HasPrefix(stuck.key, "dep:"):
		stuck.summary = strings.TrimSuffix(stuck.text, "。")
		return nil
	case strings.HasPrefix(stuck.key, "limit:"):
		next = "核对额度，按需在任务页解除限制"
		if len(stuck.choices) > 0 {
			next = "核对额度，我建议先换个可用引擎"
		}
	}
	if !strings.Contains(stuck.summary, stuck.taskID) {
		stuck.summary = stuck.taskID + " " + stuck.summary
	}
	if stuck.text != "" {
		stuck.detail = stuck.text + "\n" + stuck.detail
	}
	stuck.text = fmt.Sprintf("我这边派工停了，原因是%s，需要你运行 `%s` %s", strings.TrimSuffix(stuck.summary, "。"), command, next)
	if strings.HasPrefix(stuck.key, "space:") || stuck.key == "unassigned" {
		stuck.text = fmt.Sprintf("派工停了，我查了空间状态，原因是%s，建议先接通空间，需要你运行 `%s` %s", stuck.summary, command, next)
	}
	return nil
}

func queueChoices(recommend, alternative string) []model.Option {
	return []model.Option{{ID: "first", Label: recommend, Recommended: true}, {ID: "second", Label: alternative}}
}

func (s *Store) inspectQueueProgress(projectID string, st *ProjectStatus) (stuck queueStuck, healthyRunning []string, readyQueued []string) {
	type stalledRun struct {
		taskID    string
		title     string
		spaceName string
		quietMins int
	}
	var stalled []stalledRun
	for _, sp := range st.Spaces {
		for _, r := range sp.Running {
			if r.MaybeStuck {
				stalled = append(stalled, stalledRun{taskID: r.Task, title: r.Title, spaceName: sp.Name, quietMins: r.QuietMins})
			} else {
				healthyRunning = append(healthyRunning, r.Task)
			}
		}
	}
	sort.Strings(healthyRunning)

	// Any healthy running task means the project is actively making progress.
	if len(healthyRunning) > 0 {
		return queueStuck{}, healthyRunning, nil
	}

	// Running tasks exist, and every single one is stalled.
	if len(stalled) > 0 {
		sort.Slice(stalled, func(i, j int) bool { return stalled[i].taskID < stalled[j].taskID })
		ids := make([]string, len(stalled))
		var detailLines []string
		for i, r := range stalled {
			ids[i] = r.taskID
			mins := max(r.quietMins, int(RunStalledAfter.Minutes()))
			detailLines = append(detailLines, fmt.Sprintf("- %s %s（空间 %s，已 %d 分钟无新日志）", r.taskID, r.title, r.spaceName, mins))
		}
		return queueStuck{
			key:     "stalled:" + strings.Join(ids, ","),
			detail:  "停滞中的运行：\n" + strings.Join(detailLines, "\n"),
			taskID:  stalled[0].taskID,
			summary: stalled[0].taskID + " 长时间没动静",
		}, nil, nil
	}

	// Zero running tasks with work queued: if a space keeps failing to take work, the queue cannot
	// move however ready it looks, and engine limits are not the reason.
	if st.QueuedRuns > 0 {
		var failing []StatusSpace
		takingWork := false // another online space still takes work normally
		for _, sp := range st.Spaces {
			if sp.Dispatch.State == "failing" {
				failing = append(failing, sp)
			} else if sp.State == "online" {
				takingWork = true
			}
		}
		if len(failing) > 0 && !takingWork {
			names := make([]string, len(failing))
			var lines []string
			for i, sp := range failing {
				names[i] = sp.Name
				lines = append(lines, fmt.Sprintf("- %s：连续 %d 次领活失败，最近一次 %s，上次正常 %s\n  %s",
					sp.Name, sp.Dispatch.Failures, sp.Dispatch.LastErrorAt, sp.Dispatch.LastOKAt, sp.Dispatch.LastError))
			}
			lead := ""
			if len(st.Queued) > 0 {
				lead = st.Queued[0].Task
			}
			return queueStuck{
				key:     "dispatch:" + strings.Join(names, ","),
				text:    fmt.Sprintf("派工异常：空间 %s 在线，但一直领不到活，派工接口持续报错，不是引擎限额；%d 个运行在排队，我继续盯着，恢复后告诉你。", strings.Join(names, "、"), st.QueuedRuns),
				detail:  "领活失败记录：\n" + strings.Join(lines, "\n"),
				taskID:  lead,
				summary: "空间领活持续失败",
			}, nil, nil
		}
	}

	// Zero running tasks: check queued tasks.
	if len(st.Queued) == 0 {
		return queueStuck{}, nil, nil
	}
	for _, q := range st.Queued {
		if q.Waiting == "马上开始" || q.Waiting == "没有排队中的运行，马上重新排队" {
			readyQueued = append(readyQueued, q.Task)
		}
	}
	if len(readyQueued) > 0 {
		return queueStuck{}, nil, readyQueued
	}
	// If every queued task is only waiting for a shared slot occupied by another healthy project, do not cry wolf.
	var blocked []StatusWaiting
	for _, q := range st.Queued {
		if strings.HasPrefix(q.Waiting, "槽位已满") || strings.HasPrefix(q.Waiting, "槽位已用") {
			continue
		}
		// Waiting for an upstream task that is still moving (running, in rework, awaiting the person's
		// merge or approval) is ordinary queueing: the upstream task reports its own progress.
		if strings.HasPrefix(q.Waiting, "依赖 ") && !s.dependencyBlocked(q.Waiting) {
			continue
		}
		blocked = append(blocked, q)
	}
	if len(blocked) == 0 {
		return queueStuck{}, nil, nil
	}

	lead := blocked[0]
	w := lead.Waiting
	qDetail := "排队阻塞明细：\n" + queuedDetailLines(blocked)

	switch {
	case strings.Contains(w, "预算"):
		return queueStuck{
			key:     "budget:" + s.day(s.now()),
			text:    "队列停住了，我核对了今天的账单，已经用完每日预算，建议等明天自动恢复。",
			detail:  fmt.Sprintf("今天已花 $%.2f / 每日预算 $%.2f\n%s", st.Today.Cost, st.Today.Budget, qDetail),
			taskID:  lead.Task,
			summary: "每日预算用完",
		}, nil, nil

	case strings.Contains(w, "等你处理的事"):
		detail := qDetail
		if len(st.WaitingOnPerson.Items) > 0 {
			detail = "当前待处理项：\n" + bulletLines(st.WaitingOnPerson.Items) + "\n" + qDetail
		}
		return queueStuck{
			key:     fmt.Sprintf("wip_cap:%d:%d", st.WaitingOnPerson.Count, st.WaitingOnPerson.Cap),
			text:    fmt.Sprintf("队列卡在待处理上限了，我看了收件箱，还有 %d 件事等你确认或合并，建议先处理完再接着跑。", st.WaitingOnPerson.Count),
			detail:  detail,
			taskID:  lead.Task,
			summary: "待处理项达到上限",
			choices: queueChoices("先处理收件箱里的待办", "我去调高待处理上限"),
		}, nil, nil

	case strings.Contains(w, "还没有分配") || strings.Contains(w, "都不在线") || strings.HasSuffix(w, "："+dispatchSpaceOffline):
		detail := qDetail
		if sp := spaceDetailLines(st.Spaces); sp != "" {
			detail = sp + "\n" + qDetail
		}
		return queueStuck{
			key:     "space:" + w,
			choices: queueChoices("我去接通或分配空间", "先暂停这项任务"),
			text:    "队列停住了，我查了空间分配和在线状态，没找到能接手的空间，建议先接通或分配一个空间。",
			detail:  detail,
			taskID:  lead.Task,
			summary: "没有在线空间",
		}, nil, nil

	case strings.Contains(w, "额度") || strings.Contains(w, "限流") || strings.Contains(w, "本地规则") || strings.Contains(w, "引擎报告"):
		key := "quota:" + lead.Task
		var choices []model.Option
		text := fmt.Sprintf("%s 的引擎受限，我等引擎恢复可用后再试。", lead.Task)
		// A local retry time is not an engine reset estimate.
		if !strings.HasSuffix(w, "重置后重试") {
			key += ":unknown"
			choices = queueChoices("换个可用引擎", "等待额度恢复")
			text = fmt.Sprintf("%s 开不了工，我查到引擎受限，恢复时间还没确定，建议先换个可用引擎。", lead.Task)
		}
		return queueStuck{
			key:     key,
			choices: choices,
			text:    text,
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "引擎额度受限",
		}, nil, nil

	case w == noDispatchBinding || strings.Contains(w, "没有接") || strings.Contains(w, "没有空间能跑") ||
		strings.Contains(w, "都用不了") || strings.Contains(w, "没有可用") || strings.Contains(w, "」不可用："):
		return queueStuck{
			key:     "no_bot:" + lead.Task + ":" + w,
			choices: queueChoices("补齐 bot 或引擎配置", "先暂停这项任务"),
			text:    fmt.Sprintf("%s 开不了工，我查了 bot 的接单范围和可用引擎，没找到能接手的组合，建议先补齐配置。", lead.Task),
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "缺少可用 bot 或引擎",
		}, nil, nil

	case strings.HasPrefix(w, "依赖 "):
		depID := depTaskIDRE.FindString(w)
		depState := ""
		if depID != "" {
			if dt, err := s.Task(depID); err == nil {
				depState = dt.State
			}
		}
		var text string
		var choices []model.Option
		switch depState {
		case "parked":
			text = fmt.Sprintf("%s 卡在依赖上了，我查到 %s 已经停下，建议先处理它再继续。", lead.Task, depID)
		case "paused":
			choices = queueChoices("恢复 "+depID, "继续等待")
			text = fmt.Sprintf("%s 卡在依赖上了，我查到 %s 暂停了，建议先恢复它再继续。", lead.Task, depID)
		case "canceled":
			choices = queueChoices("调整依赖", "先暂停这项任务")
			text = fmt.Sprintf("%s 开不了工，我查了依赖链，发现前置任务 %s 已经取消，建议先调整依赖。", lead.Task, depID)
		default:
			text = fmt.Sprintf("%s 还没开工，我查了依赖链，要等 %s 完成后才能继续。", lead.Task, firstNonEmpty(depID, "前置任务"))
		}
		return queueStuck{
			key:     fmt.Sprintf("dep:%s:%s", depID, depState),
			text:    text,
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "等待前置依赖",
			choices: choices,
		}, nil, nil

	default:
		return queueStuck{
			key:     "blocked:" + truncate(w, 40),
			text:    fmt.Sprintf("队列卡住了，我查了排队记录，%s 等 %d 个任务还没满足开工条件，我会继续跟进。", lead.Task, len(blocked)),
			detail:  qDetail,
			taskID:  lead.Task,
			summary: truncate(w, 40),
		}, nil, nil
	}
}

// dependencyBlocked reports whether a "依赖 …" wait needs someone to act: the upstream task stopped
// (parked, paused, canceled) or cannot be found.
func (s *Store) dependencyBlocked(waiting string) bool {
	depID := depTaskIDRE.FindString(waiting)
	if depID == "" {
		return true
	}
	dt, err := s.Task(depID)
	if err != nil {
		return true
	}
	switch dt.State {
	case "parked", "paused", "canceled":
		return true
	}
	return false
}

func recoverySentence(healthyRunning, readyQueued []string) (text, leadTask string) {
	if len(healthyRunning) > 0 {
		leadTask = healthyRunning[0]
		return fmt.Sprintf("我确认队列恢复了，%s 已经跑起来了。", joinTaskIDs(healthyRunning)), leadTask
	}
	if len(readyQueued) > 0 {
		leadTask = readyQueued[0]
		return fmt.Sprintf("我确认队列恢复正常了，接下来就能开工 %s。", joinTaskIDs(readyQueued)), leadTask
	}
	return "我确认之前的阻塞已经解除，队列恢复正常了。", ""
}

// short keeps a brief hotfix summary in the PM sentence and folds longer details.
func short(s string) bool {
	s = strings.TrimSpace(s)
	return s != "" && !strings.Contains(s, "\n") && len([]rune(s)) <= MaxLineRunes
}

func joinTaskIDs(ids []string) string {
	if len(ids) <= 3 {
		return strings.Join(ids, "、")
	}
	return fmt.Sprintf("%s 等 %d 个任务", strings.Join(ids[:3], "、"), len(ids))
}

func queuedDetailLines(items []StatusWaiting) string {
	lines := make([]string, 0, len(items))
	for _, q := range items {
		lines = append(lines, fmt.Sprintf("- %s %s：%s", q.Task, q.Title, q.Waiting))
	}
	return strings.Join(lines, "\n")
}

func bulletLines(items []string) string {
	lines := make([]string, 0, len(items))
	for _, it := range items {
		lines = append(lines, "- "+it)
	}
	return strings.Join(lines, "\n")
}

func spaceDetailLines(spaces []StatusSpace) string {
	if len(spaces) == 0 {
		return "空间状态：未分配空间"
	}
	lines := make([]string, 0, len(spaces))
	for _, sp := range spaces {
		line := fmt.Sprintf("- %s（%s，%d 槽位", sp.Name, sp.State, sp.Slots)
		if ps := sp.ProjectSlots; ps.Running+ps.OtherProjects+ps.Unknown > 0 {
			line += fmt.Sprintf("：本项目在跑 %d", ps.Running)
			if note := OtherProjectsNote(ps); note != "" {
				line += "，" + note
			}
		}
		lines = append(lines, line+"）")
	}
	return "空间状态：\n" + strings.Join(lines, "\n")
}
