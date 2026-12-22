package store

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// ---------- the bot pool ----------
//
// A task that was not given a bot on purpose (not pinned) goes to whichever bot of the right role can
// run it when it is its turn: the bot takes the task's size (Bot.Levels), and its engine — or its
// fallback — is usable on the space asking for work. The previous bot comes first (a rework continues
// its session), then idle bots before busy ones, then the team order.

type poolBot struct {
	id, name, engine, engineKey, fallback, model string
}

// runRole is the bot role that does a kind of run.
func runRole(kind string) string {
	switch kind {
	case "design", "plan":
		return kind
	}
	return "dev"
}

// takesLevel: a bot with no levels takes any size.
func takesLevel(levels []string, size string) bool {
	if len(levels) == 0 {
		return true
	}
	if size == "" {
		size = "medium"
	}
	return contains(levels, size)
}

// pickPoolBot returns the bot that should run this task's next run on spaceID, ok=false when no bot of
// the pool can run it there now.
func pickPoolBot(tx *sql.Tx, spaceID, projectID, kind, size, previous string) (poolBot, bool) {
	return pickGrantedBot(tx, spaceID, projectID, kind, size, previous, nil)
}

func pickGrantedBot(tx *sql.Tx, spaceID, projectID, kind, size, previous string, shares map[string]flow.BotShare) (poolBot, bool) {
	return pickRankedBot(tx, spaceID, projectID, kind, size, previous, shares, false)
}

func pickRankedBot(tx *sql.Tx, spaceID, projectID, kind, size, previous string, shares map[string]flow.BotShare, keepPrevious bool) (poolBot, bool) {
	rows, err := tx.Query(`SELECT id, name, engine, engine_key, fallback_engine, model, levels, status FROM bots
		WHERE project_id=? AND role=? AND enabled=1 AND deleted=0 ORDER BY position, id`, projectID, runRole(kind))
	if err != nil {
		return poolBot{}, false
	}
	type row struct {
		b      poolBot
		levels []string
		busy   bool
	}
	var all []row
	for rows.Next() {
		var r row
		var levels, status string
		rows.Scan(&r.b.id, &r.b.name, &r.b.engine, &r.b.engineKey, &r.b.fallback, &r.b.model, &levels, &status)
		if shares != nil && shares[r.b.id].Additional == 0 {
			continue
		}
		decodeJSON(levels, &r.levels)
		r.busy = status == "working"
		all = append(all, r)
	}
	rows.Close()
	// BotWipCap: bots holding fewer started tasks than the cap come first, so work does not pile up on one
	// bot that may run out of quota. It is a preference: with every bot at the cap the old order applies.
	under := map[string]bool{}
	if cap := projectWipCap(tx, projectID); cap > 0 {
		for _, r := range all {
			under[r.b.id] = underWipCap(tx, cap, r.b.id)
		}
	}
	// Without a slot plan retain the existing previous/idle/busy preference.
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if keepPrevious && (a.b.id == previous) != (b.b.id == previous) {
			return a.b.id == previous
		}
		if under[a.b.id] != under[b.b.id] {
			return under[a.b.id]
		}
		x, y := shares[a.b.id], shares[b.b.id]
		if x.Running != y.Running {
			return x.Running < y.Running
		}
		if (a.b.id == previous) != (b.b.id == previous) {
			return a.b.id == previous
		}
		if shares == nil {
			return !a.busy && b.busy
		}
		return x.Utilization < y.Utilization
	})
	// 95% is a preference, not a rejection. Keep a usable primary as a last resort.
	var reserve poolBot
	for _, r := range all {
		if !takesLevel(r.levels, size) {
			continue
		}
		primary := engineUsable(tx, spaceID, r.b.engineKey, r.b.id)
		keep := keepPrevious && r.b.id == previous
		if (primary && (keep || engineUtilization(tx, spaceID, r.b.engineKey) < NearlyOutOfQuota)) ||
			engineUsable(tx, spaceID, r.b.fallback, r.b.id) {
			return r.b, true
		}
		if primary && reserve.id == "" {
			reserve = r.b
		}
	}
	return reserve, reserve.id != ""
}

// pickResolveBot picks the dev bot for a merge-queue conflict resolution on spaceID. Resolving conflicts
// is a small, narrow job, so it goes to the bots that take small tasks, the ones taking the fewest sizes
// first (a bot kept for easy work usually runs a cheaper model), then the team order. Its primary engine
// must be usable here, or its fallback. ok=false: no such bot can run it here now.
func pickResolveBot(tx *sql.Tx, spaceID, projectID string) (poolBot, bool) {
	rows, err := tx.Query(`SELECT id, name, engine, engine_key, fallback_engine, model, levels FROM bots
		WHERE project_id=? AND role='dev' AND enabled=1 AND deleted=0 ORDER BY position, id`, projectID)
	if err != nil {
		return poolBot{}, false
	}
	type row struct {
		b    poolBot
		span int
	}
	var all []row
	for rows.Next() {
		var r row
		var levels string
		var lv []string
		rows.Scan(&r.b.id, &r.b.name, &r.b.engine, &r.b.engineKey, &r.b.fallback, &r.b.model, &levels)
		decodeJSON(levels, &lv)
		if !takesLevel(lv, "small") || r.b.engineKey == "script" {
			continue
		}
		r.span = len(lv)
		if r.span == 0 {
			r.span = len(validSizes) // takes any size
		}
		all = append(all, r)
	}
	rows.Close()
	sort.SliceStable(all, func(i, j int) bool { return all[i].span < all[j].span })
	for _, r := range all {
		if engineUsable(tx, spaceID, r.b.engineKey, r.b.id) {
			return r.b, true
		}
		if engineUsable(tx, spaceID, r.b.fallback, r.b.id) {
			r.b.engineKey, r.b.engine = r.b.fallback, engineLabel(r.b.fallback)
			return r.b, true
		}
	}
	return poolBot{}, false
}

// hasResolveBot: the project has a bot that may resolve conflicts (see pickResolveBot).
func hasResolveBot(tx *sql.Tx, projectID string) bool {
	rows, err := tx.Query("SELECT levels, engine_key FROM bots WHERE project_id=? AND role='dev' AND enabled=1 AND deleted=0", projectID)
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var levels, key string
		var lv []string
		rows.Scan(&levels, &key)
		decodeJSON(levels, &lv)
		if takesLevel(lv, "small") && key != "script" {
			return true
		}
	}
	return false
}

// poolCoverage separates automatic matches from enabled same-role bots that
// PM can explicitly pin via ReassignTask. No engine or slot check is implied.
type poolCoverage struct {
	names, keys, manual []string
}

func inspectPool(tx *sql.Tx, projectID, kind, size string) (poolCoverage, error) {
	var c poolCoverage
	rows, err := tx.Query("SELECT name, levels,engine_key,fallback_engine FROM bots WHERE project_id=? AND role=? AND enabled=1 AND deleted=0 ORDER BY position,id", projectID, runRole(kind))
	if err != nil {
		return c, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, levels, key, fallback string
		var lv []string
		if err := rows.Scan(&name, &levels, &key, &fallback); err != nil {
			return c, err
		}
		decodeJSON(levels, &lv)
		if takesLevel(lv, size) {
			c.names = append(c.names, name)
			c.keys = append(c.keys, key, fallback)
		} else {
			c.manual = append(c.manual, name)
		}
	}
	return c, rows.Err()
}

func poolSummary(tx *sql.Tx, projectID, kind, size string) (string, []string) {
	c, err := inspectPool(tx, projectID, kind, size)
	if err != nil {
		return "", nil
	}
	if len(c.names) == 0 {
		return "没有接这个难度的 bot（在 bot 详情里设置它接哪些难度）", nil
	}
	return "能接它的 " + strings.Join(c.names, "、") + " 现在都用不了（没有可用引擎）", c.keys
}

// ---------- reassigning ----------

// ReassignTask gives a task to another bot of the right role and pins it there. A queued run moves to
// the new bot; a running one is stopped and its step queued again for the new bot.
func (s *Store) ReassignTask(taskID, botID string) (*model.Task, error) {
	return s.reassignTask(taskID, botID, "pm", nil)
}

// ReassignTaskInstance is ReassignTask onto one API engine instance of the bot's API engine (T-266);
// instance 0 lets the task run on whichever instance can take it.
func (s *Store) ReassignTaskInstance(taskID, botID string, instance int64) (*model.Task, error) {
	return s.reassignTask(taskID, botID, "pm", &instance)
}

// reassignTask hands the task to botID. instance (when not nil) also pins it to that API engine instance
// (0 clears the pin); otherwise a pin the new bot cannot use (not on the API engine) is dropped.
func (s *Store) reassignTask(taskID, botID, author string, instance *int64) (*model.Task, error) {
	err := s.write([]string{TopicTasks, TopicMessages, TopicBots}, func(tx *sql.Tx) error {
		now := s.now()
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.Kind == "parent" {
			return fail(409, "STATE", "%s 是需求容器，请操作子任务", t.ID)
		}
		if t.State == "done" || t.State == "canceled" {
			return fail(409, "STATE", "%s is already finished", taskID)
		}
		var role, name, project string
		var enabled, deleted bool
		if err := tx.QueryRow("SELECT role, name, project_id, enabled, deleted FROM bots WHERE id=?", botID).Scan(&role, &name, &project, &enabled, &deleted); err != nil {
			return fail(404, "NOT_FOUND", "bot %s not found", botID)
		}
		want := runRole(t.Kind)
		if project != t.ProjectID || role != want || deleted {
			return fail(400, "INVALID", "%s 不能接这个任务：要同一项目里的%s bot", name, map[string]string{"dev": "开发", "design": "设计", "plan": "方案"}[want])
		}
		if !enabled {
			return fail(400, "INVALID", "%s 已停用", name)
		}
		var engine, engineKey string
		if err := tx.QueryRow("SELECT engine, engine_key FROM bots WHERE id=?", botID).Scan(&engine, &engineKey); err != nil {
			return err
		}
		if want == "plan" && (engineKey == "" || engineKey == "script") {
			return fail(400, "INVALID", "%s 不能写方案：方案 bot 要用 agent 引擎", name)
		}
		oldInstance := taskAPIInstance(tx, taskID)
		newInstance := oldInstance
		if instance != nil {
			newInstance = *instance
		} else if !botUsesAPI(tx, botID) {
			newInstance = 0
		}
		if newInstance != oldInstance || (instance != nil && newInstance != 0) {
			if err := setTaskAPIInstance(tx, taskID, botID, newInstance); err != nil {
				return err
			}
		}
		if _, err := tx.Exec("UPDATE tasks SET bot_id=?, bot_pinned=1, updated=? WHERE id=?", botID, now, taskID); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET bot_id=?, engine=? WHERE task_id=? AND state='queued' AND kind IN "+reassignableRuns, botID, engine, taskID); err != nil {
			return err
		}
		if err := stopForReassign(tx, now, taskID, botID, name); err != nil {
			return err
		}
		// T-266: on another instance of the same bot it is still a reassignment, said the same way.
		var onInstance string
		if newInstance > 0 && newInstance != oldInstance {
			onInstance = "，用 " + apiInstanceDisplay(tx, APIInstanceKey(newInstance))
		}
		if t.BotID == botID && onInstance == "" {
			return nil
		}
		if t.BotID != botID {
			if err := syncDispatch(tx, t.ProjectID, taskID, botID); err != nil {
				return err
			}
		}
		// The person (or PM) hands it over in their own words and @s the new bot.
		text := taskID + " 我改派给你了" + onInstance + "，接着做吧"
		if author == "user" {
			text = taskID + " 改派给你来做吧" + onInstance
		}
		_, err = insertMessage(tx, now, "group:"+t.ProjectID, author, "text", map[string]any{"text": text, "taskId": taskID, "to": botID})
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(taskID)
}

// reassignableRuns are the run kinds a reassignment moves to the new bot.
const reassignableRuns = "('dev','design','investigate','plan')"

// reassignWaitState is the state a task waits in for the new bot after its running step was stopped:
// one the scheduler takes that step from (runnableTaskState). Every reassignable run kind needs one;
// a missing entry used to leave plan tasks with an empty state nobody could pick up (T-671).
var reassignWaitState = map[string]string{"dev": "ready", "design": "designing", "investigate": "ready", "plan": "ready"}

// stopForReassign stops the task's running agent step and queues it again for botID, in the caller's
// transaction. When nothing runs but a step is already queued (a repeated reassignment), it does
// nothing more: the queued run was moved to botID already, so there is still exactly one.
func stopForReassign(tx *sql.Tx, now int64, taskID, botID, name string) error {
	var runID, kind string
	err := tx.QueryRow("SELECT id, kind FROM runs WHERE task_id=? AND state='running' AND kind IN "+reassignableRuns+" ORDER BY started DESC LIMIT 1", taskID).Scan(&runID, &kind)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	state, ok := reassignWaitState[kind]
	if !ok {
		return fmt.Errorf("reassign %s: no waiting state for a %s run", taskID, kind)
	}
	if _, err := tx.Exec("UPDATE runs SET state='canceled', ended=?, summary='改派给 '||?, cancel=1 WHERE task_id=? AND state='running' AND kind IN "+reassignableRuns, now, name, taskID); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE bots SET status='idle', activity='', current_task_id='' WHERE current_task_id=?", taskID); err != nil {
		return err
	}
	var queued int
	if err := tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND state='queued' AND kind IN "+reassignableRuns, taskID).Scan(&queued); err != nil {
		return err
	}
	if queued == 0 {
		if err := queueRun(tx, now, taskID, kind, botID, 1); err != nil {
			return err
		}
	}
	_, err = tx.Exec("UPDATE tasks SET state=? WHERE id=?", state, taskID)
	return err
}

// ---------- engines that keep failing ----------

// QuickFailure: an agent run that failed this soon, having changed nothing, says more about the engine
// (out of quota, signed out, misconfigured) than about the task.
const QuickFailure = 3 * time.Minute

// EngineFailsToPause: this many quick failures in a row pause the engine on that space for a while, as
// if it were out of quota; the pause doubles each time it trips again (up to EnginePauseMax).
const (
	EngineFailsToPause = 2
	EnginePauseFirst   = 30 * time.Minute
	EnginePauseMax     = 4 * time.Hour
)

// noteEngineResult counts quick failures per engine and space. It returns a reason when the engine was
// just paused ("" otherwise). A run that got anywhere resets the count.
func (s *Store) noteEngineResult(tx *sql.Tx, spaceID, engine, botID, runID string, quick bool, summary string) (string, error) {
	if !quick {
		tx.Exec("UPDATE engine_accounts SET fails=0 WHERE space_id=? AND engine=?", spaceID, engine)
		return "", nil
	}
	tx.Exec("UPDATE engine_accounts SET fails=fails+1 WHERE space_id=? AND engine=?", spaceID, engine)
	var fails int
	if tx.QueryRow("SELECT fails FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engine).Scan(&fails) != nil || fails < EngineFailsToPause {
		return "", nil
	}
	pause := EnginePauseFirst
	for n := fails - EngineFailsToPause; n > 0 && pause < EnginePauseMax; n-- {
		pause *= 2
	}
	pause = min(pause, EnginePauseMax)
	now := s.now()
	record := limitRecord{RunID: runID, SpaceID: spaceID, BotID: botID, Engine: engine, CheckedAt: now, RetryAt: now + pause.Milliseconds(), Failures: fails}
	record.Source, record.Raw = "quick_failure", summary
	if err := record.save(tx); err != nil {
		return "", err
	}
	return engine + " " + record.reason(), nil
}

func taskPinned(tx *sql.Tx, taskID string) bool {
	pinned, _ := taskPinnedErr(tx, taskID)
	return pinned
}

// taskPinnedErr is taskPinned for the dispatch path: a failed read is an error, not "the pool".
func taskPinnedErr(tx *sql.Tx, taskID string) (bool, error) {
	var pinned bool
	err := tx.QueryRow("SELECT bot_pinned FROM tasks WHERE id=?", taskID).Scan(&pinned)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return pinned, err
}

// UnpinTask hands a task back to the bot pool: its next run goes to whichever suitable bot can take it.
func (s *Store) UnpinTask(taskID string) error { return s.unpinTask(taskID, "pm") }

// unpinTask is UnpinTask said by author: the person ("user") or PM.
func (s *Store) unpinTask(taskID, author string) error {
	return s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.Kind == "parent" {
			return fail(409, "STATE", "%s 是需求容器，请操作子任务", t.ID)
		}
		if _, err := tx.Exec("UPDATE tasks SET bot_pinned=0, updated=? WHERE id=?", s.now(), taskID); err != nil {
			return err
		}
		text := taskID + " 我交给 bot 池了，轮到它时由能接的 bot 来做"
		if author == "user" {
			text = taskID + " 交给 bot 池吧，轮到时谁能接谁来做"
		}
		return say(tx, s.now(), t.ProjectID, author, chatLine{Text: text, TaskID: taskID})
	})
}
