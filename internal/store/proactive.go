package store

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"cadora/internal/brand"
	"cadora/internal/model"
)

// Proactive PM progress updates (T-157 C1/C2, rule pm-proactive-patrol):
//   - C1: when a batch of tasks (a parent container's sub-tasks, or a standalone wave of 2+ tasks
//     draining the queue) is completely merged, PM proactively posts a short first-person update.
//   - C2: when a project's queue gets stuck (stalled runs or queued tasks all blocked with 0 running)
//     or recovers from being stuck, PM proactively posts a short first-person update stating where it
//     is stuck and what happens next, deduplicated by fingerprint in pm_state.

var depTaskIDRE = regexp.MustCompile(`\bT-\d+\b`)

// postPMProactive posts a single proactive first-person PM progress update to both the project group
// chat and PM chat. insertMessage automatically runs formatPMBody to enforce C3/C4.
func postPMProactive(tx *sql.Tx, now int64, projectID, text, detail, taskID string) error {
	if err := say(tx, now, projectID, "pm", chatLine{Text: text, Detail: detail, TaskID: taskID}); err != nil {
		return err
	}
	return mirrorPM(tx, now, projectID, chatLine{Text: text, Detail: detail, TaskID: taskID})
}

func mirrorPM(tx *sql.Tx, now int64, projectID string, line chatLine) error {
	body := line.body(tx, projectID)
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
			rows, err := tx.Query("SELECT id, title FROM tasks WHERE parent_id=? ORDER BY id", t.ParentID)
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
}

// ReportQueueProgress inspects every project's queue and proactively posts a short PM message
// whenever a project transitions into a stuck state or recovers from one. Deduplicated by fingerprint.
func (s *Store) ReportQueueProgress() error {
	rows, err := s.db.Query("SELECT id FROM projects ORDER BY id")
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
	st, err := s.Status(projectID)
	if err != nil {
		return err
	}
	stuck, healthyRunning, readyQueued := s.inspectQueueProgress(projectID, st)
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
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
			if !strings.HasPrefix(stuck.key, "stalled:") && (snapshot.reasons[stuck.taskID] == "" || snapshot.reasons[stuck.taskID] == "马上开始") {
				return nil
			}
			if err := stuck.explainStop(tx, projectID, st, snapshot); err != nil {
				return err
			}
		}
		if stuck.key != "" && stuck.key != oldKey {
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
			if strings.HasPrefix(n.cause, "limit:") && n.cause == stuck.key && n.line.TaskID != stuck.taskID {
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
		if stuck.key == oldKey {
			return nil
		}
		if stuck.key != "" {
			if _, err := tx.Exec(`INSERT INTO pm_state(project_id, queue_stuck_key, queue_stuck_summary, updated) VALUES(?,?,?,?)
				ON CONFLICT(project_id) DO UPDATE SET queue_stuck_key=excluded.queue_stuck_key, queue_stuck_summary=excluded.queue_stuck_summary, updated=excluded.updated`,
				projectID, stuck.key, stuck.summary, now); err != nil {
				return err
			}
			if shared {
				return mirrorPM(tx, now, projectID, chatLine{Text: stuck.text, Detail: stuck.detail, TaskID: stuck.taskID})
			}
			return postPMProactive(tx, now, projectID, stuck.text, stuck.detail, stuck.taskID)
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
	case strings.HasPrefix(stuck.key, "stalled:"):
		stuck.summary = "队列卡在 " + stuck.taskID + "，超时后我会重新排队"
		next = "核对运行状态"
	case stuck.key == "space_offline":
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
		stuck.key = "no_bot:" + runRole(kind)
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
	case stuck.key == "wip_cap":
		stuck.summary = fmt.Sprintf("已到待处理上限（%d 件）", st.WaitingOnPerson.Count)
		next = "查看待处理项，处理完我就继续"
	case strings.HasPrefix(stuck.key, "dep:"):
		stuck.summary = strings.TrimSuffix(stuck.text, "。")
		next = "检查上游任务"
	case strings.HasPrefix(stuck.key, "limit:"):
		next = "核对额度，按需在任务页解除限制"
	}
	if !strings.Contains(stuck.summary, stuck.taskID) {
		stuck.summary = stuck.taskID + " " + stuck.summary
	}
	stuck.text = fmt.Sprintf("我这边派工停了，原因是%s，需要你运行 `%s` %s", strings.TrimSuffix(stuck.summary, "。"), command, next)
	return nil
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
			key:     "wip_cap",
			detail:  detail,
			taskID:  lead.Task,
			summary: "待处理项达到上限",
		}, nil, nil

	case strings.Contains(w, "还没有分配") || strings.Contains(w, "都不在线"):
		detail := qDetail
		if sp := spaceDetailLines(st.Spaces); sp != "" {
			detail = sp + "\n" + qDetail
		}
		return queueStuck{
			key:     "space_offline",
			detail:  detail,
			taskID:  lead.Task,
			summary: "没有在线空间",
		}, nil, nil

	case strings.Contains(w, "额度") || strings.Contains(w, "限流") || strings.Contains(w, "本地规则") || strings.Contains(w, "引擎报告"):
		return queueStuck{
			key:     "quota:" + lead.Task,
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "引擎额度受限",
		}, nil, nil

	case strings.Contains(w, "没有接") || strings.Contains(w, "没有空间能跑") || strings.Contains(w, "都用不了") || strings.Contains(w, "没有可用"):
		return queueStuck{
			key:     "no_bot:" + lead.Task,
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
		switch depState {
		case "parked":
			text = fmt.Sprintf("%s 卡在依赖上了，我在等 %s，但 %s 已经停下，处理完它之后队列就会接着跑。", lead.Task, depID, depID)
		case "paused":
			text = fmt.Sprintf("%s 卡在依赖上了，我在等 %s，但 %s 现在暂停着，恢复它之后就会接着跑。", lead.Task, depID, depID)
		case "canceled":
			text = fmt.Sprintf("%s 依赖的 %s 已经取消，我等依赖调整后再开始。", lead.Task, depID)
		default:
			text = fmt.Sprintf("%s 卡在依赖上了，我等 %s 完成后再开始。", lead.Task, firstNonEmpty(depID, "前置任务"))
		}
		return queueStuck{
			key:     fmt.Sprintf("dep:%s:%s", depID, depState),
			text:    text,
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "等待前置依赖",
		}, nil, nil

	default:
		return queueStuck{
			key:     "blocked:" + truncate(w, 40),
			detail:  qDetail,
			taskID:  lead.Task,
			summary: truncate(w, 40),
		}, nil, nil
	}
}

func recoverySentence(healthyRunning, readyQueued []string) (text, leadTask string) {
	if len(healthyRunning) > 0 {
		leadTask = healthyRunning[0]
		return fmt.Sprintf("队列恢复了，%s 已经重新跑起来，我会按顺序跟进。", joinTaskIDs(healthyRunning)), leadTask
	}
	if len(readyQueued) > 0 {
		leadTask = readyQueued[0]
		return fmt.Sprintf("卡住的问题解开了，队列恢复正常，我接下来安排 %s 开工。", joinTaskIDs(readyQueued)), leadTask
	}
	return "我看过了，队列已经恢复正常。", ""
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
		lines = append(lines, fmt.Sprintf("- %s（%s，%d 槽位）", sp.Name, sp.State, sp.Slots))
	}
	return "空间状态：\n" + strings.Join(lines, "\n")
}
