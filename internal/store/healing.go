package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"cadora/internal/model"
)

// Diagnose inside the scheduler transaction. RunLog uses the store's only DB
// connection, so read just the last block of the worker log directly here.
type diagnosis struct {
	run, detail string
	// raw is the machine state behind the diagnosis (every bot and engine account): kept in the run's
	// log for whoever investigates, never shown in chat, where it was a wall of ids nobody could read.
	raw     string
	blocked bool
}

func (s *Store) diagnose(tx *sql.Tx, task string) (diagnosis, error) {
	var d diagnosis
	var summary, limit string
	err := tx.QueryRow(`SELECT id,summary,limit_record FROM runs WHERE task_id=?
 ORDER BY started>0 DESC,rowid DESC LIMIT 1`, task).Scan(&d.run, &summary, &limit)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return d, err
	}
	tail := ""
	var logErr error
	if d.run != "" {
		f, err := os.Open(s.logPath(d.run))
		if err == nil {
			defer f.Close()
			info, err := f.Stat()
			if err != nil {
				return d, err
			}
			buf := make([]byte, 4096)
			n, err := f.ReadAt(buf, max(0, info.Size()-4096))
			if err != nil && err != io.EOF {
				logErr = err
			}
			lines := strings.Split(strings.TrimSpace(string(buf[:n])), "\n")
			tail = strings.Join(lines[max(0, len(lines)-6):], "\n")
		} else if !os.IsNotExist(err) {
			logErr = err
		}
	}
	d.detail = fmt.Sprintf("%s 最近运行 %s 日志末尾：%s", task, firstNonEmpty(d.run, "无"), firstNonEmpty(tail, summary, "无"))
	if limit != "" {
		d.detail += "\n引擎判定：" + limit
	}
	// UNION (not UNION ALL) terminates even on a cyclic wait chain.
	var upstream, bots, accounts string
	if err := tx.QueryRow(`WITH RECURSIVE chain(id) AS (
 SELECT value FROM tasks,json_each(tasks.deps) WHERE tasks.id=?
 UNION SELECT j.value FROM chain c JOIN tasks t ON t.id=c.id JOIN json_each(t.deps) j WHERE t.state<>'done')
 SELECT COALESCE(group_concat(c.id||'='||COALESCE(t.state,'未知')),'无'),count(*) FILTER(WHERE t.state IS NOT 'done')>0
 FROM chain c LEFT JOIN tasks t ON t.id=c.id`, task).Scan(&upstream, &d.blocked); err != nil {
		return d, err
	}
	if err := tx.QueryRow(`SELECT COALESCE(group_concat(b.id||'='||b.status||'/'||b.engine||' enabled='||b.enabled||' levels='||b.levels),'无')
 FROM bots b JOIN tasks t ON t.project_id=b.project_id WHERE t.id=? AND b.deleted=0`, task).Scan(&bots); err != nil {
		return d, err
	}
	if err := tx.QueryRow(`SELECT COALESCE(group_concat(s.id||'/'||s.state||' '||e.engine||'='||e.state||' 使用率='||e.utilization||' 重置='||e.limited_until||' '||e.limit_reason),'无')
 FROM tasks t JOIN space_assignments a ON a.project_id=t.project_id JOIN spaces s ON s.id=a.space_id JOIN engine_accounts e ON e.space_id=s.id WHERE t.id=?`, task).Scan(&accounts); err != nil {
		return d, err
	}
	d.detail += "\n上游：" + upstream
	d.raw = "bot：" + bots + "\n引擎额度：" + accounts
	return d, logErr
}

// logDetail is what goes into the run's log: the detail shown in chat plus the raw machine state.
func (d diagnosis) logDetail() string {
	if d.raw == "" {
		return d.detail
	}
	return d.detail + "\n" + d.raw
}

func recordPM(tx *sql.Tx, now int64, run, text, detail string) error {
	// Keep the audit trail in the run's existing JSON so it commits atomically
	// with the scheduler change, including on databases predating self-healing.
	_, err := tx.Exec(`UPDATE runs SET result=json_set(result, '$.pmLog',
		coalesce(json_extract(result,'$.pmLog'),'') || ?) WHERE id=?`,
		fmt.Sprintf("[%d] PM %s\n%s\n", now, text, detail), run)
	return err
}

// A failed action is rolled back on its own. Parking the task and filing the
// decision in the surrounding transaction prevents another sweep retrying it.
func (s *Store) heal(tx *sql.Tx, now int64, task, reason string, action func(*flowTx, diagnosis) error) error {
	t, err := taskTx(tx, task)
	if err != nil {
		return err
	}
	f := &flowTx{s: s, tx: tx, t: t, now: now}
	d, err := s.diagnose(tx, task)
	d.detail = reason + "\n" + d.detail
	if err == nil {
		if _, err = tx.Exec("SAVEPOINT healing"); err != nil {
			return err
		}
		if err = action(f, d); err == nil {
			_, err = tx.Exec("RELEASE healing")
			return err
		}
		if _, rollbackErr := tx.Exec("ROLLBACK TO healing"); rollbackErr != nil {
			return rollbackErr
		}
		if _, releaseErr := tx.Exec("RELEASE healing"); releaseErr != nil {
			return releaseErr
		}
	}
	d.detail += "\n处理失败：" + err.Error()
	if err := cancelActive(tx, now, task); err != nil {
		return err
	}
	return f.stopHealing(d, "自愈失败")
}

func (f *flowTx) stopHealing(d diagnosis, reason string) error {
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked',parked_reason=?,updated=? WHERE id=?", reason, f.now, f.t.ID); err != nil {
		return err
	}
	text := fmt.Sprintf("%s %s，我已停止自动处理，等你决定", f.t.ID, reason)
	if err := recordPM(f.tx, f.now, d.run, text, d.logDetail()); err != nil {
		return err
	}
	if err := f.say("pm", chatLine{Text: text, Detail: d.detail}); err != nil {
		return err
	}
	return f.decision("pm_healing", text, []model.Option{{ID: "retry", Label: "重试"}, {ID: "cancel", Label: "取消任务"}})
}

func (f *flowTx) healed(d diagnosis, run, text, bot string) error {
	if err := recordPM(f.tx, f.now, run, text, d.logDetail()); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: text, Detail: d.detail, Mentions: []string{bot}})
}

// Space inventory can disprove a slot claim before the normal lost-run
// timeout. Allow two worker heartbeat periods for a claim in flight.
func (s *Store) reconcileSlots(tx *sql.Tx, now int64, space string, running []string) error {
	if running == nil {
		return nil
	}
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.heartbeat FROM runs r JOIN tasks t ON t.id=r.task_id
 WHERE r.state='running' AND r.cancel=0 AND r.space_id=? AND (`+runnableTaskState+`)`, space)
	if err != nil {
		return err
	}
	type claim struct {
		run, task string
		heartbeat int64
	}
	var claims []claim
	for rows.Next() {
		var c claim
		if err := rows.Scan(&c.run, &c.task, &c.heartbeat); err != nil {
			rows.Close()
			return err
		}
		claims = append(claims, c)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, c := range claims {
		if contains(running, c.run) {
			if _, err := tx.Exec("UPDATE runs SET heartbeat=? WHERE id=?", now, c.run); err != nil {
				return err
			}
		} else if now-c.heartbeat > RunLostAfter.Milliseconds()/2 {
			reason := fmt.Sprintf("空间 %s 的运行清单没有 %s，距上次心跳 %d 秒", space, c.run, (now-c.heartbeat)/1000)
			if err := s.releaseSlot(tx, now, c.task, c.run, reason); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) releaseSlot(tx *sql.Tx, now int64, task, run, reason string) error {
	return s.heal(tx, now, task, reason, func(f *flowTx, d diagnosis) error {
		var bot, kind string
		var attempt int
		var repair bool
		if err := tx.QueryRow("SELECT bot_id,kind,attempt,repair FROM runs WHERE id=? AND task_id=? AND state='running'", run, task).Scan(&bot, &kind, &attempt, &repair); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET state='lost',ended=?,summary=?,cancel=1 WHERE id=?", now, reason, run); err != nil {
			return err
		}
		if kind == "verify" {
			if err := stopAcceptanceProgress(tx, now, task, run); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE bots SET status='idle',activity='',current_task_id=''
  WHERE id=? AND current_task_id=? AND NOT EXISTS (SELECT 1 FROM runs WHERE bot_id=? AND state='running')`, bot, task, bot); err != nil {
			return err
		}
		d.run = run
		if attempt >= MaxAttempts {
			return f.stopHealing(d, fmt.Sprintf("连续失联 %d 次，我已释放槽位", attempt))
		}
		if err := queueRun(tx, now, task, kind, bot, attempt+1); err != nil {
			return err
		}
		if repair {
			if _, err := tx.Exec("UPDATE runs SET repair=1 WHERE task_id=? AND state='queued'", task); err != nil {
				return err
			}
		}
		text := fmt.Sprintf("我释放了 %s 的槽位，已按原顺序重新排队", task)
		if bot != "" {
			text += "，交给 " + at(tx, bot, "原 bot") + " 接续"
		}
		return f.healed(d, run, text, bot)
	})
}

// A pool run can be reassigned even when every development slot is full.
// Keep explicit assignments and conflict repairs on their own bot.
func (f *flowTx) availableBot(kind, previous string) (string, error) {
	return f.findAvailableBot(kind, previous, false)
}

func (f *flowTx) findAvailableBot(kind, previous string, keepPrevious bool) (string, error) {
	p, err := projectTx(f.tx, f.t.ProjectID)
	if err != nil {
		return "", err
	}
	rows, err := f.tx.Query("SELECT id FROM spaces WHERE state='online' ORDER BY id")
	if err != nil {
		return "", err
	}
	var spaces []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return "", err
		}
		spaces = append(spaces, id)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	var choice string
	for _, sp := range spaces {
		if !spaceAllowed(f.tx, p.ID, sp, kind, p.Settings) {
			continue
		}
		if kind == "investigate" && (!spaceHasFeature(f.tx, sp, FeatureInvestigate) || !investigateSpaceOK(f.tx, f.t.ID, p.ID, sp, p.Settings)) {
			continue
		}
		if kind == "design" && designRunsInCode(f.tx, f.t.PrototypeID, f.t.Branch, p.Settings) && !spaceHasFeature(f.tx, sp, FeatureDesignCode) {
			continue
		}
		b, ok := pickRankedBot(f.tx, sp, p.ID, kind, f.t.Size, previous, nil, keepPrevious, 0)
		if !ok {
			continue
		}
		if b.id == previous {
			return previous, nil
		}
		if choice == "" {
			choice = b.id
		}
	}
	return choice, nil
}

func (f *flowTx) assignQueued(run, bot string) error {
	if _, err := f.tx.Exec("UPDATE runs SET bot_id=?,engine=(SELECT engine FROM bots WHERE id=?) WHERE id=? AND state='queued'", bot, bot, run); err != nil {
		return err
	}
	if _, err := f.tx.Exec("UPDATE tasks SET bot_id=?,updated=? WHERE id=?", bot, f.now, f.t.ID); err != nil {
		return err
	}
	return syncDispatch(f.tx, f.t.ProjectID, f.t.ID, bot)
}

// QueueChanged wakes the control-plane sweep without going through a PM
// conversation, a model request, or a worker slot. Coalesce bursts.
func (s *Store) QueueChanged() <-chan struct{} { return s.queueChanged }
func (s *Store) signalQueueChange() {
	select {
	case s.queueChanged <- struct{}{}:
	default:
	}
}

// Repair queued pool assignments whose recipient can no longer take the work.
// Leave the queue position, budgets and actual claim to NextRun.
func (s *Store) repairAssignments(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT r.id,t.id,r.bot_id,r.kind,r.state FROM runs r JOIN tasks t ON t.id=r.task_id
 LEFT JOIN bots b ON b.id=r.bot_id
 WHERE r.cancel=0 AND r.repair=0 AND t.bot_pinned=0 AND r.kind IN ('dev','design','investigate','plan')
 AND json_extract(nullif(r.result,''),'$.transientCount') IS NULL
 AND ((r.state='queued' AND (` + runnableTaskState + `))
 OR (r.state='suspended' AND t.state='parked' AND t.merge_repair_at=0 AND r.quota_reset_id=0
 AND NOT EXISTS (SELECT 1 FROM runs newer WHERE newer.task_id=t.id AND newer.rowid>r.rowid)
 AND (b.id IS NULL OR b.deleted OR NOT b.enabled OR
 (json_array_length(b.levels)>0 AND NOT EXISTS (SELECT 1 FROM json_each(b.levels) WHERE value=t.size))
 OR NOT EXISTS (SELECT 1 FROM space_assignments a JOIN spaces sp ON sp.id=a.space_id
 JOIN engine_accounts e ON e.space_id=sp.id WHERE a.project_id=t.project_id AND sp.state='online' AND e.engine=b.engine AND ` + accountOpen("e", "b.id") + `))))
 AND t.kind<>'parent'
 AND NOT EXISTS (SELECT 1 FROM runs live WHERE live.task_id=t.id AND live.state='running')
 ORDER BY ` + dispatchOrder)
	if err != nil {
		return err
	}
	type candidate struct{ run, task, bot, kind, state string }
	var list []candidate
	for rows.Next() {
		var c candidate
		if err := rows.Scan(&c.run, &c.task, &c.bot, &c.kind, &c.state); err != nil {
			rows.Close()
			return err
		}
		list = append(list, c)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, c := range list {
		if c.state == "suspended" {
			if _, err := s.takeOverQuota(tx, now, c.task, c.run, c.kind, c.bot, "原引擎额度受限"); err != nil {
				return err
			}
			continue
		}
		t, err := taskTx(tx, c.task)
		if err != nil {
			return err
		}
		f := &flowTx{tx: tx, t: t}
		// A queued run can count against its own bot's WIP cap. Keep any
		// eligible recipient before considering the ranking for a replacement.
		bot, err := f.findAvailableBot(c.kind, firstNonEmpty(c.bot, t.BotID), true)
		if err != nil {
			return err
		}
		if bot == "" || bot == c.bot {
			continue
		}
		if err := s.heal(tx, now, c.task, "原派工没有可用的引擎或接手人", func(f *flowTx, d diagnosis) error {
			if d.blocked {
				return nil
			}
			if _, kept := keptForQuota(tx, f.t.ProjectID, c.task, c.bot, c.kind); kept {
				// Started and its bot is out of quota: it waits for that bot (T-158).
				return nil
			}
			if err := f.assignQueued(c.run, bot); err != nil {
				return err
			}
			return f.healed(d, c.run, "我已把 "+c.task+" 改派给 "+at(tx, bot, "可用的 bot"), bot)
		}); err != nil {
			return err
		}
	}
	return nil
}

// These tasks have already moved on. Preserve their current state and do
// not queue another attempt when Sweep cancels the incompatible run.
func (s *Store) reportStaleSlots(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT r.id,t.id,t.project_id,r.kind,t.state FROM runs r JOIN tasks t ON t.id=r.task_id
 WHERE r.state='running' AND r.cancel=0 AND NOT (` + runnableTaskState + `)`)
	if err != nil {
		return err
	}
	type stale struct{ run, task, project, kind, state string }
	var list []stale
	for rows.Next() {
		var c stale
		if err := rows.Scan(&c.run, &c.task, &c.project, &c.kind, &c.state); err != nil {
			rows.Close()
			return err
		}
		list = append(list, c)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, c := range list {
		d, err := s.diagnose(tx, c.task)
		if err != nil {
			d.detail += "\n读取诊断失败：" + err.Error()
		}
		d.detail += fmt.Sprintf("\n%s 的运行阶段 %s 与任务状态 %s 不符", c.run, c.kind, c.state)
		text := "我已释放 " + c.task + " 旧运行空占的槽位"
		if err := recordPM(tx, now, c.run, text, d.logDetail()); err != nil {
			return err
		}
		if err := say(tx, now, c.project, "pm", chatLine{Text: text, TaskID: c.task, Detail: d.detail}); err != nil {
			return err
		}
	}
	return nil
}

// A different engine may become available after the original suspension.
// Retire that suspension atomically so its reset cannot enqueue a second run.
func (s *Store) takeOverQuota(tx *sql.Tx, now int64, task, run, kind, previous, reason string) (bool, error) {
	if started, _ := taskStarted(tx, task); started {
		// Started: it waits for its own bot's quota, keeping its session and work directory (T-158).
		return false, nil
	}
	handled := true
	err := s.heal(tx, now, task, reason, func(f *flowTx, d diagnosis) error {
		bot, err := f.availableBot(kind, previous)
		if err != nil {
			return err
		}
		if bot == "" || d.blocked {
			handled = false
			return nil
		}
		if err := queueRun(tx, now, task, kind, bot, 1); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET state='canceled' WHERE id=?", run); err != nil {
			return err
		}
		state := "ready"
		if kind == "design" {
			state = "designing"
		}
		if _, err := tx.Exec("UPDATE tasks SET state=?,bot_id=?,parked_reason='',updated=? WHERE id=?", state, bot, now, task); err != nil {
			return err
		}
		if err := syncDispatch(tx, f.t.ProjectID, task, bot); err != nil {
			return err
		}
		return f.healed(d, run, "我已把 "+task+" 交给 "+at(tx, bot, "可用的 bot")+" 接续", bot)
	})
	return handled, err
}
