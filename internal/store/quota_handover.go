package store

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// ---------- out of quota: hand over work not started yet (T-158) ----------
//
// When a bot runs out of quota, what happens to its tasks depends on whether they have started:
//
//   - not started (no run of its own that did anything, no commit, nothing on the task branch): it goes
//     to another bot that takes its size and whose engine is usable now, without waiting for the quota.
//     The bot that ran out says so in the group, and the old run keeps why and to whom (run record).
//   - started: it stays with its bot, waiting for the quota to come back (its session and work directory
//     belong to that bot). A pool task is not taken by another bot of the pool either.
//   - no bot can take it: it keeps waiting, showing when the quota comes back, or that it waits for it.
//
// Parent tasks never get here: they have no runs of their own (spec cadora/parent-task-flow).

// quotaHold is a bot that cannot run anywhere now because its engine accounts are out of quota.
type quotaHold struct {
	spaceID, space, account, reason, source string
	until                                   int64
	reset                                   bool
}

// botQuotaHold reports whether botID cannot run a step of kind on any online space allowed for the
// project because its engine (and fallback) are out of quota there. A bot whose engine is merely
// missing, paused for failing fast (quick_failure), or whose spaces are offline is not held by quota.
func botQuotaHold(tx *sql.Tx, projectID, botID, kind string) (quotaHold, bool) {
	var key, fallback string
	if botID == "" || tx.QueryRow("SELECT engine_key, fallback_engine FROM bots WHERE id=?", botID).Scan(&key, &fallback) != nil {
		return quotaHold{}, false
	}
	p, err := projectTx(tx, projectID)
	if err != nil {
		return quotaHold{}, false
	}
	type sp struct{ id, name string }
	var spaces []sp
	rows, err := tx.Query("SELECT id, name FROM spaces WHERE state='online' ORDER BY name, id")
	if err != nil {
		return quotaHold{}, false
	}
	for rows.Next() {
		var x sp
		rows.Scan(&x.id, &x.name)
		spaces = append(spaces, x)
	}
	rows.Close()
	var hold quotaHold
	for _, x := range spaces {
		if !botBoundToSpace(tx, botID, x.id) || !spaceAllowed(tx, projectID, x.id, kind, p.Settings) {
			continue
		}
		// T-266: the plain API engine stands for each of its instances (each has its own account).
		for _, k := range append(apiAccountKeys(tx, key), apiAccountKeys(tx, fallback)...) {
			if k == "" {
				continue
			}
			if engineUsable(tx, x.id, k, botID) {
				return quotaHold{}, false
			}
			label := engineLabel(k)
			var h quotaHold
			err := tx.QueryRow(`SELECT limited_until, limit_reason, limit_reset, limit_source FROM engine_accounts e
				WHERE space_id=? AND engine=? AND `+accountBlocks("e", "?")+` AND limit_source<>'quick_failure'`, x.id, label, botID).
				Scan(&h.until, &h.reason, &h.reset, &h.source)
			if err == nil && (hold.account == "" || h.until < hold.until) {
				h.spaceID, h.space, h.account = x.id, x.name, label
				hold = h
			}
		}
	}
	return hold, hold.account != ""
}

// taskStarted reports whether a task has any progress a new bot would lose: a run that did something
// (anything but a quota stop that changed nothing), a commit, or changes on its branch. why says which.
func taskStarted(tx dbq, taskID string) (started bool, why string) {
	return readTaskStarted(sqlScan(tx), func(query string, args ...any) (dbRows, error) {
		return tx.Query(query, args...)
	}, taskID)
}

func readTaskStarted(scan func(string, []any, ...any) error, query func(string, ...any) (dbRows, error), taskID string) (started bool, why string) {
	var changed string
	var rework int
	if err := scan("SELECT changed_files, rework_count FROM tasks WHERE id=?", []any{taskID}, &changed, &rework); err != nil {
		return true, "读不到任务，按已开工处理"
	}
	var files []string
	decodeJSON(changed, &files)
	if len(files) > 0 {
		return true, "任务分支已有改动"
	}
	if rework > 0 {
		return true, "任务已返工过"
	}
	rows, err := query("SELECT id, state, COALESCE(result,'') FROM runs WHERE task_id=? AND (started>0 OR state='running') ORDER BY rowid", taskID)
	if err != nil {
		return true, "读不到运行记录，按已开工处理"
	}
	defer rows.Close()
	for rows.Next() {
		var id, state, raw string
		rows.Scan(&id, &state, &raw)
		if state == "running" {
			return true, id + " 正在运行"
		}
		var r RunResult
		decodeJSON(raw, &r)
		if raw == "" || !emptyQuotaStop(r) {
			return true, "已有运行记录 " + id
		}
	}
	return false, ""
}

// emptyQuotaStop: a run the engine refused for quota before it did anything — no commit, no push, no
// changed file, no output. It is no progress: the task has not started.
func emptyQuotaStop(r RunResult) bool {
	return r.Outcome == "quota" && r.Commits == 0 && !r.Pushed && r.FilesChanged == 0 && len(r.Files) == 0 &&
		len(r.BranchFiles) == 0 && !(r.Known && r.OutputTokens > 0)
}

// keptForQuota: the task has started and its bot is out of quota, so it waits for that bot (rule: no
// other bot of the pool takes it over). The hold says what it waits for.
func keptForQuota(tx *sql.Tx, projectID, taskID, botID, kind string) (quotaHold, bool) {
	if botID == "" {
		return quotaHold{}, false
	}
	hold, ok := botQuotaHold(tx, projectID, botID, kind)
	if !ok {
		return quotaHold{}, false
	}
	if started, _ := taskStarted(tx, taskID); !started {
		return quotaHold{}, false
	}
	return hold, true
}

// pickStandIn picks the bot that takes over a task its bot cannot run for quota: same role, takes the
// size, enabled, and its engine (or fallback) usable now on an online space allowed for the project.
// Idle bots first, then the team order.
func pickStandIn(tx *sql.Tx, projectID, kind, size, exclude string) (poolBot, bool) {
	return pickStandInWith(tx, projectID, kind, exclude, func(lv []string) bool { return takesLevel(lv, size) })
}

// pickStandInWith is pickStandIn with the levels it accepts given by accept; only names it to those bots.
// Bots under the project's started-task cap (BotWipCap) come first.
func pickStandInWith(tx *sql.Tx, projectID, kind, exclude string, accept func([]string) bool, only ...string) (poolBot, bool) {
	p, err := projectTx(tx, projectID)
	if err != nil {
		return poolBot{}, false
	}
	var spaces []string
	rows, err := tx.Query("SELECT id FROM spaces WHERE state='online' ORDER BY name, id")
	if err != nil {
		return poolBot{}, false
	}
	for rows.Next() {
		var id string
		rows.Scan(&id)
		spaces = append(spaces, id)
	}
	rows.Close()
	var allowed []string
	for _, id := range spaces {
		if spaceAllowed(tx, projectID, id, kind, p.Settings) {
			allowed = append(allowed, id)
		}
	}
	rows, err = tx.Query(`SELECT id, name, engine, engine_key, fallback_engine, model, levels, status FROM bots
		WHERE project_id=? AND role=? AND enabled=1 AND deleted=0 AND id<>? ORDER BY position, id`, projectID, runRole(kind), exclude)
	if err != nil {
		return poolBot{}, false
	}
	type row struct {
		b    poolBot
		busy bool
	}
	var list []row
	for rows.Next() {
		var r row
		var levels, status string
		var lv []string
		rows.Scan(&r.b.id, &r.b.name, &r.b.engine, &r.b.engineKey, &r.b.fallback, &r.b.model, &levels, &status)
		decodeJSON(levels, &lv)
		if !accept(lv) || (len(only) > 0 && !contains(only, r.b.id)) {
			continue
		}
		r.busy = status == "working"
		list = append(list, r)
	}
	rows.Close()
	cap := p.Settings.BotWipCap
	for _, under := range []bool{true, false} {
		for _, busy := range []bool{false, true} {
			for _, r := range list {
				if r.busy != busy || underWipCap(tx, cap, r.b.id) != under {
					continue
				}
				for _, id := range allowed {
					if engineUsable(tx, id, r.b.engineKey, r.b.id) || engineUsable(tx, id, r.b.fallback, r.b.id) {
						return r.b, true
					}
				}
			}
		}
	}
	return poolBot{}, false
}

// quotaHandOver moves a task that has not started from a bot out of quota to stand-in. oldRun (queued or
// suspended) is retired with the reason and the result written on it; a new run is queued for stand-in.
func (s *Store) quotaHandOver(tx *sql.Tx, now int64, projectID, taskID, kind, oldRun, from string, hold quotaHold, to poolBot) error {
	fromName := firstNonEmpty(botName(tx, from), from)
	evidence := hold.account + " " + s.limitHint(hold.reason, hold.until, hold.reset)
	record := fmt.Sprintf("%s 的 %s 额度用完，%s 还没开工（没有运行记录、提交或任务分支改动），改派给 %s。判定依据：%s", fromName, hold.account, taskID, to.name, evidence)
	if _, err := tx.Exec("UPDATE runs SET state='canceled', ended=CASE WHEN ended=0 THEN ? ELSE ended END, summary=? WHERE id=?", now, truncate(record, 300), oldRun); err != nil {
		return err
	}
	if err := queueRun(tx, now, taskID, kind, to.id, 1); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE runs SET summary=? WHERE task_id=? AND bot_id=? AND state='queued'",
		truncate(fmt.Sprintf("由 %s 改派（%s 额度用完，见 %s）", fromName, hold.account, oldRun), 300), taskID, to.id); err != nil {
		return err
	}
	state := map[string]string{"dev": "ready", "design": "designing", "investigate": "ready"}[kind]
	if _, err := tx.Exec("UPDATE tasks SET bot_id=?, state=?, parked_reason='', updated=? WHERE id=?", to.id, state, now, taskID); err != nil {
		return err
	}
	tx.Exec("UPDATE bots SET status='idle', activity='', current_task_id='' WHERE id=? AND current_task_id=?", from, taskID)
	// The wait is over: the old bot's "waiting for quota" line no longer applies.
	if _, err := tx.Exec("DELETE FROM task_waits WHERE task_id=?", taskID); err != nil {
		return err
	}
	if err := syncDispatch(tx, projectID, taskID, to.id); err != nil {
		return err
	}
	return say(tx, now, projectID, botAuthor(from), chatLine{
		TaskID:   taskID,
		Text:     fmt.Sprintf("我的 %s 额度用完了，%s 还没开工，改派给 %s 来做", hold.account, taskID, at(tx, to.id, to.name)),
		Detail:   "判定依据：" + evidence + "\n改派前检查：" + taskID + " 没有运行记录、提交或任务分支改动\n运行记录：" + oldRun + " 已取消并记下改派原因",
		Mentions: []string{to.id},
	})
}

// quotaTriage hands over the waiting tasks that have not started and whose bot is out of quota (queued,
// or parked on a quota stop), when another bot can take them. Started tasks and tasks no bot can take
// keep waiting. Called from Sweep and when a run stops for quota.
func (s *Store) quotaTriage(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.kind, r.bot_id, t.project_id, t.size
		FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.kind<>'parent' AND r.kind IN ('dev','design','investigate','plan') AND r.bot_id<>''
		AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.state='running')
		AND ((r.state='queued' AND r.cancel=0 AND (` + runnableTaskState + `))
			OR (r.state='suspended' AND t.state='parked' AND (t.kind<>'design' OR r.kind='design')
				AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid)))
		ORDER BY r.rowid`)
	if err != nil {
		return err
	}
	type waiting struct {
		run, task, kind, bot, project, size string
	}
	var list []waiting
	for rows.Next() {
		var w waiting
		if err := rows.Scan(&w.run, &w.task, &w.kind, &w.bot, &w.project, &w.size); err != nil {
			rows.Close()
			return err
		}
		list = append(list, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, w := range list {
		hold, held := botQuotaHold(tx, w.project, w.bot, w.kind)
		if !held {
			continue
		}
		if started, _ := taskStarted(tx, w.task); started {
			continue
		}
		to, ok := pickStandIn(tx, w.project, w.kind, w.size, w.bot)
		if !ok {
			// Only a bigger bot could take it now. He decided (2026-12-21) that work not started goes to
			// another bot rather than waiting for the quota, without a card; the hand-over line says so.
			need := rankOf(w.size)
			to, ok = pickStandInWith(tx, w.project, w.kind, w.bot, func(lv []string) bool { return topLevel(lv) > need })
		}
		if !ok {
			continue
		}
		if err := s.quotaHandOver(tx, now, w.project, w.task, w.kind, w.run, w.bot, hold, to); err != nil {
			return err
		}
	}
	return nil
}

// keptWaiting is what a started task waiting for its own bot's quota shows.
func (s *Store) keptWaiting(tx *sql.Tx, botID string, hold quotaHold) string {
	name := firstNonEmpty(botName(tx, botID), botID)
	text := "已开工，留给 " + name + "，等 " + hold.account + " 额度恢复后由 " + name + " 接着做："
	return text + strings.TrimSpace(hold.space+" · "+hold.account+" "+s.limitHint(hold.reason, hold.until, hold.reset))
}

// ---------- out of quota while a run is going: free the slot at once (T-240) ----------
//
// The space stops the engine on its first quota event, commits and pushes what was done so far to the
// task branch, and reports a quota stop; that report (FinishRun) is what frees the run's slot and marks the
// task as waiting for quota. The event itself arrives a moment earlier and is acted on straight away, so
// nothing more is dispatched to the bot in the meantime:
//
//   - the pause is recorded for the run's bot and engine (the final report replaces it with its own data);
//   - the bot's other waiting tasks that have not started go to a stand-in now (T-158);
//   - the bot shows that it is saving its progress before letting go of the slot.

// quotaEvent handles a quota event of a running run. A repeat within the same run changes nothing.
func (s *Store) quotaEvent(tx *sql.Tx, now int64, spaceID, runID, botID string, e RunEvent) error {
	var engineName, limitRecordRaw string
	if err := tx.QueryRow("SELECT engine, limit_record FROM runs WHERE id=?", runID).Scan(&engineName, &limitRecordRaw); err != nil {
		return err
	}
	if limitRecordRaw != "" || engineName == "" {
		return nil // already recorded for this run
	}
	retry := e.ResetAt
	if retry <= now {
		retry = now + time.Hour.Milliseconds()
	}
	record := limitRecord{RunID: runID, SpaceID: spaceID, BotID: botID, Engine: engineName, CheckedAt: now, ResetAt: e.ResetAt, RetryAt: retry}
	record.Source = "engine"
	record.Raw = truncate(e.Text, 2000)
	if err := record.save(tx); err != nil {
		return err
	}
	if botID != "" {
		tx.Exec("UPDATE bots SET activity=? WHERE id=?", engineName+" 额度用完，保存进度后释放槽位", botID)
	}
	tx.Exec("UPDATE runs SET summary=? WHERE id=?", "额度用完，保存进度后释放槽位", runID)
	return s.quotaTriage(tx, now)
}
