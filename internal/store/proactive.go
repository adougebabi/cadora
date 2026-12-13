package store

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"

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
		shared := false
		// Also pick up existing queues on the first patrol after migration.
		if _, err := checkDependencyChanges(tx, now); err != nil {
			return err
		}
		snapshot := s.waitReasonsTx(tx, projectID)
		covered, err := snapshot.graph.announced(tx, projectID)
		if err != nil {
			return err
		}
		for _, n := range snapshot.notices {
			if covered[n.line.TaskID] {
				continue
			}
			if n.line.TaskID == stuck.taskID {
				shared = true
				if strings.HasPrefix(stuck.key, "dep:") {
					n.line.Text = stuck.text
				} else {
					stuck.text = n.line.Text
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
		var oldKey, oldSummary string
		err = tx.QueryRow("SELECT queue_stuck_key, queue_stuck_summary FROM pm_state WHERE project_id=?", projectID).Scan(&oldKey, &oldSummary)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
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
		mins := max(stalled[0].quietMins, int(RunStalledAfter.Minutes()))
		text := fmt.Sprintf("队列卡在 %s 上了，它已经 %d 分钟没动静，我继续盯着，超时会自动重新排队。", stalled[0].taskID, mins)
		if len(stalled) > 1 {
			text = fmt.Sprintf("队列卡住了，%s 等 %d 个任务都超过 %d 分钟没动静，我继续盯着，超时会自动重新排队。", stalled[0].taskID, len(stalled), mins)
		}
		return queueStuck{
			key:     "stalled:" + strings.Join(ids, ","),
			text:    text,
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
			text:    "队列先停住了，今天的预算已经用完，明天会自动恢复，想接着跑可以在项目设置里调高预算。",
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
			text:    fmt.Sprintf("队列卡在待处理上限了，现在有 %d 件事等你确认或合并，处理完后就会自动接着跑。", st.WaitingOnPerson.Count),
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
			text:    "队列现在动不了，项目没有在线的可用空间，把空间连上或在项目设置里分配一个就会自动开工。",
			detail:  detail,
			taskID:  lead.Task,
			summary: "没有在线空间",
		}, nil, nil

	case strings.Contains(w, "额度") || strings.Contains(w, "限流") || strings.Contains(w, "本地规则") || strings.Contains(w, "引擎报告"):
		return queueStuck{
			key:     "quota:" + lead.Task,
			text:    fmt.Sprintf("%s 的引擎受限，我等引擎恢复可用后再试。", lead.Task),
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "引擎额度受限",
		}, nil, nil

	case strings.Contains(w, "没有接") || strings.Contains(w, "没有空间能跑") || strings.Contains(w, "都用不了") || strings.Contains(w, "没有可用"):
		return queueStuck{
			key:     "no_bot:" + lead.Task,
			text:    fmt.Sprintf("队列卡住了，%s 现在没有能接手的 bot 或可用引擎，补一个对应 bot 或给引擎换个空间就会继续。", lead.Task),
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
			key:     fmt.Sprintf("dep:%s->%s:%s", lead.Task, depID, depState),
			text:    text,
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "等待前置依赖",
		}, nil, nil

	default:
		return queueStuck{
			key:     "blocked:" + lead.Task + ":" + truncate(w, 40),
			text:    fmt.Sprintf("队列现在卡住了，%s 等 %d 个任务暂时动不了，解开阻塞条件后会自动继续。", lead.Task, len(blocked)),
			detail:  qDetail,
			taskID:  lead.Task,
			summary: "队列阻塞",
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
