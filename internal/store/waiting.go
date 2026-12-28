package store

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strings"
	"time"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/model"
)

// RunStalledAfter: a running run whose log has not grown for this long is shown as possibly stuck.
const RunStalledAfter = 10 * time.Minute

// RunOvertimeGrace: a run still "running" this long past its time limit is given up on (the space should
// have stopped it at the limit), so it never holds a slot for good.
const RunOvertimeGrace = 10 * time.Minute

type waitSnapshot struct {
	graph   waitGraph
	order   map[string]string
	blocked map[string]string
	notices []waitNotice
	reasons map[string]string
	ranks   map[string]int
	targets map[string]*model.QuotaTarget
	// failures: tasks held before any request because the API engine's settings are incomplete
	// (engine.FailureConfig), so the task page shows the way to the settings.
	failures map[string]string
}

// waitReasons follows NextRun. Dependency and quota waits have no dispatch rank.
func (s *Store) waitReasons(projectID string) waitSnapshot {
	return s.ReadDB(context.Background(), "wait_reasons", projectID).waitReasons(projectID)
}

func (s DBReader) waitReasons(projectID string) waitSnapshot {
	tx, finish, err := s.begin()
	if err != nil {
		return waitSnapshot{}
	}
	defer finish(nil)
	return s.waitReasonsTx(tx, projectID)
}

func (s *Store) waitReasonsTx(tx *sql.Tx, projectID string) waitSnapshot {
	snapshot := waitSnapshot{
		order: map[string]string{}, blocked: map[string]string{},
		reasons: map[string]string{}, ranks: map[string]int{}, targets: map[string]*model.QuotaTarget{},
		failures: map[string]string{},
	}
	out, targets := snapshot.reasons, snapshot.targets
	p, err := projectTx(tx, projectID)
	if err != nil {
		return snapshot
	}
	st := p.Settings
	sit, err := situation(tx, projectID, st, s.now())
	if err != nil {
		return snapshot
	}

	type spaceInfo struct {
		id, name, state, holder    string
		free, slots, busy, merging int
	}
	var spaces []spaceInfo
	// Count all occupants, but only name a sole holder from this project.
	rows, err := tx.Query(`SELECT s.id, s.name, s.state, s.slots, COUNT(r.id), `+mergesOnSpace("s.id")+`,
		CASE WHEN COUNT(r.id)=1 THEN COALESCE(MAX(CASE WHEN t.project_id=? THEN t.id END),'') ELSE '' END
		FROM spaces s LEFT JOIN (runs r JOIN tasks t ON t.id=r.task_id AND `+regularSlot+`) ON r.space_id=s.id
		GROUP BY s.id ORDER BY s.name, s.id`, projectID)
	if err != nil {
		return snapshot
	}
	for rows.Next() {
		var sp spaceInfo
		if err := rows.Scan(&sp.id, &sp.name, &sp.state, &sp.slots, &sp.busy, &sp.merging, &sp.holder); err != nil {
			rows.Close()
			return snapshot
		}
		sp.free = max(sp.slots-sp.busy, 0)
		spaces = append(spaces, sp)
	}
	rows.Close()
	if rows.Err() != nil {
		return snapshot
	}

	queued, err := queuedRuns(tx, projectID)
	if err != nil {
		return snapshot
	}
	graph := dependencyGraph(queued, sit.DoneTasks)
	snapshot.graph = graph
	over, spend := overBudget(tx, projectID, s.day(s.now()), st)
	for _, q := range queued {
		if q.retryAt > s.now() {
			out[q.task] = q.retryLabel
			continue
		}
		if _, seen := out[q.task]; seen {
			continue
		}
		fc := flow.Candidate{RunKind: q.kind, ProjectID: projectID, TaskID: q.task}
		if deps := graph[q.task]; len(deps) > 0 {
			if reason := flow.DependencyError(deps, sit.DoneTasks); reason != "" {
				snapshot.blocked[q.task] = "dependency_error"
				out[q.task] = reason
				continue
			}
			snapshot.blocked[q.task] = "dependency"
			out[q.task] = graph.reason(q.task)
			line := chatLine{TaskID: q.task, Text: fmt.Sprintf("%s 在等 %s 做完再开始", q.task, deps[0]), Detail: out[q.task]}
			snapshot.notices = append(snapshot.notices, waitNotice{"dep:" + deps[0], line})
			continue
		}
		agent := agentRun(q.kind)
		if agent && over {
			snapshot.blocked[q.task] = "quota"
			out[q.task] = fmt.Sprintf("今天的预算 $%.2f 已用完（已花 $%.2f），明天自动恢复；也可以在项目设置里调高", st.DailyBudget, spend.Cost)
			continue
		}
		snapshot.ranks[q.task] = len(snapshot.ranks) + 1
		reason := map[string]string{"high": "高", "medium": "中", "low": "低"}[q.priority] + "优先级 · "
		switch {
		case q.kind == "integrate":
			reason = "按进入合并队列的顺序"
		case q.manual:
			reason = "手动调整顺序"
		case q.parent != "":
			reason += fmt.Sprintf("%s 第 %d 步", q.parent, q.step)
		case q.kind == "design":
			reason += "设计先行"
		default:
			reason += "按创建顺序"
		}
		snapshot.order[q.task] = reason
		decodeJSON(q.areas, &fc.Areas)
		decodeJSON(q.files, &fc.Files)
		fc.QueuedAt = q.queuedAt
		if ok, why := flow.Eligible(fc, *sit); !ok {
			if strings.HasPrefix(why, "等你处理的事") {
				why += fmt.Sprintf("（上限 %d，可以先处理收件箱，或在项目设置里调高）", st.HumanWipCap)
			}
			out[q.task] = why
			continue
		}
		// A started task whose bot is out of quota waits for that bot (T-158): no other bot of the pool.
		var kept quotaHold
		var isKept bool
		if agent {
			kept, isKept = keptForQuota(tx, projectID, q.task, q.bot, q.kind)
		}
		var boundSpace, bindingReason string
		bound := agent && q.pinned || q.kind == "verify" && q.bot != ""
		if bound {
			binding, err := readDispatchBinding(tx, q.bot)
			if err != nil {
				out[q.task] = "读取 bot 的引擎绑定失败"
				continue
			}
			if agent {
				binding.key = dispatchAPIKey(binding.key, q.apiInstance)
			}
			q.engine, q.fallback = binding.key, ""
			boundSpace = binding.space
			bindingReason = binding.unavailable(tx, q.bot, q.kind)
			if binding.space == "" || binding.key == "" || binding.state != "online" || binding.disabled {
				out[q.task] = bindingReason
				continue
			}
		}
		// Which spaces could take it: allowed for this kind, online, able to run it (plan-draft for a plan...)
		// and (for agent runs) with the engine. The same checks, in the same terms, as nextRun (T-674).
		var allowed, online, capable, withEngine []*spaceInfo
		var incapable string
		var readFailed error
		designInCode := q.kind == "design" && designRunsInCode(tx, q.prototype, q.branch, st)
		for i := range spaces {
			sp := &spaces[i]
			ok, err := runSpaceAllowed(tx, q.task, projectID, sp.id, q.kind, st)
			if err != nil {
				readFailed = err
				break
			}
			if !ok {
				continue
			}
			if bound && sp.id != boundSpace {
				continue
			}
			allowed = append(allowed, sp)
			if sp.state != "online" {
				continue
			}
			online = append(online, sp)
			why, err := spaceCapable(tx, sp.id, q.kind, designInCode)
			if err != nil {
				readFailed = err
				break
			}
			if why != "" {
				incapable = why
				continue
			}
			capable = append(capable, sp)
			if q.kind == "resolve" {
				if _, ok := pickResolveBot(tx, sp.id, projectID); ok {
					withEngine = append(withEngine, sp)
				}
				continue
			}
			if isKept {
				continue
			}
			if agent && !q.pinned {
				if _, ok := pickPoolBot(tx, sp.id, projectID, q.kind, q.size, q.bot); ok {
					withEngine = append(withEngine, sp)
				}
				continue
			}
			if bound {
				if bindingReason == "" {
					withEngine = append(withEngine, sp)
				}
				continue
			}
			if !agent || engineUsable(tx, sp.id, q.engine, q.bot) || engineUsable(tx, sp.id, q.fallback, q.bot) {
				withEngine = append(withEngine, sp)
			}
		}
		switch {
		case readFailed != nil:
			out[q.task] = "读取空间分配或能力失败，稍后再看"
			continue
		case len(allowed) == 0:
			out[q.task] = "项目还没有分配能做这一步的空间"
			continue
		case len(online) == 0:
			out[q.task] = "能做这一步的空间都不在线"
			continue
		case len(capable) == 0:
			out[q.task] = "在线的空间都" + strings.TrimPrefix(incapable, "空间") + "，等空间自动更新后开工"
			continue
		case len(withEngine) == 0:
			keys := []string{q.engine, q.fallback}
			if q.kind == "resolve" {
				out[q.task] = "能解决冲突的 bot 现在都用不了（没有可用引擎，或空间还没更新）"
				continue
			} else if isKept {
				keys = nil
			} else if !q.pinned && agent {
				out[q.task], keys = poolSummary(tx, projectID, q.kind, q.size)
			} else if blocked := apiInstanceBlocked(tx, q.engine); blocked != "" {
				// T-266: the instance it runs on is switched off, deleted or not set up: it waits in 等待中
				// (no slot held, nothing sent) and starts by itself once the instance can take work again.
				out[q.task] = firstNonEmpty(bindingReason, blocked)
				snapshot.blocked[q.task] = "quota"
				delete(snapshot.ranks, q.task)
				delete(snapshot.order, q.task)
				if strings.Contains(blocked, "配置完整") {
					snapshot.failures[q.task] = engine.FailureConfig
				}
				continue
			} else if apiNoInstance(tx, q.engine) {
				out[q.task] = firstNonEmpty(bindingReason, "API 引擎的实例都已停用：到「设置 → 引擎」启用一个，或改派给其他引擎；在此之前不占槽位、不会发出请求")
				snapshot.blocked[q.task] = "quota"
				delete(snapshot.ranks, q.task)
				delete(snapshot.order, q.task)
				continue
			} else if missing := apiEngineMissing(tx, q.engine); len(missing) > 0 {
				// C4: held before dispatch, nothing is sent. It starts by itself once the settings are saved.
				out[q.task] = firstNonEmpty(bindingReason, "API 引擎还没配置完整（缺 "+strings.Join(missing, "、")+"）：到「设置 → 引擎 → API 引擎」补上后自动开工，在此之前不会发出请求")
				snapshot.failures[q.task] = engine.FailureConfig
				continue
			} else if bindingReason != "" {
				out[q.task] = bindingReason
			} else if lbl := apiInstanceDisplay(tx, q.engine); lbl != "" {
				out[q.task] = "没有空间能跑这个引擎（" + lbl + "）"
			} else {
				out[q.task] = "没有空间能跑这个引擎"
			}
			// Only consider accounts that could serve this task, including fallbacks.
			var earliest int64
			var limit waitNotice
			for _, sp := range online {
				var accountKeys []string
				for _, key := range keys {
					accountKeys = append(accountKeys, apiAccountKeys(tx, key)...) // T-266: every instance of the plain API engine
				}
				for _, key := range accountKeys {
					if key == "" {
						continue
					}
					var until, probeAt int64
					var reason, source, note, limitBot string
					var reset bool
					label := engineLabel(key)
					err := tx.QueryRow("SELECT limited_until,limit_reason,limit_reset,limit_source,probe_at,probe_note,limit_bot FROM engine_accounts WHERE space_id=? AND engine=? AND state='limited'", sp.id, label).Scan(&until, &reason, &reset, &source, &probeAt, &note, &limitBot)
					if err == nil && q.pinned && limitBot != "" && limitBot != q.bot {
						continue // paused for another bot only (T-303): not what holds this one
					}
					if err == nil && (earliest == 0 || until < earliest) {
						earliest = until
						delete(targets, q.task)
						limit = waitNotice{}
						if source != "quick_failure" {
							limit = s.limitNotice(q.task, sp.id, sp.name, label, source, until, reset)
						}
						// T-306: a local pause can be lifted from the task too.
						targets[q.task] = &model.QuotaTarget{SpaceID: sp.id, Name: label, LocalPause: source == "quick_failure"}
						out[q.task] = sp.name + " · " + label + " " + s.limitHint(reason, until, reset) + s.probeHint(probeAt, note)
					}
				}
			}
			if isKept {
				out[q.task] = s.keptWaiting(tx, q.bot, kept)
				limit = s.limitNotice(q.task, kept.spaceID, kept.space, kept.account, kept.source, kept.until, kept.reset)
				targets[q.task] = &model.QuotaTarget{SpaceID: kept.spaceID, Name: kept.account}
			}
			if targets[q.task] != nil {
				snapshot.blocked[q.task] = "quota"
				delete(snapshot.ranks, q.task)
				delete(snapshot.order, q.task)
			}
			if limit.cause != "" {
				limit.line.Detail = q.task + "：" + out[q.task]
				snapshot.notices = append(snapshot.notices, limit)
			}
			continue
		}
		if q.kind == "integrate" {
			out[q.task] = fmt.Sprintf("在线可用空间的合并槽位已满（每台 %d 个），等合并结束", MergeSlotsPerSpace)
			for _, sp := range withEngine {
				if sp.merging < MergeSlotsPerSpace {
					sp.merging++
					sit.Integrating = true
					sit.IntegratingTask = q.task
					out[q.task] = "马上开始"
					break
				}
			}
			continue
		}
		var free *spaceInfo
		for _, sp := range withEngine {
			if sp.free > 0 {
				free = sp
				break
			}
		}
		if free == nil {
			used, total, ahead := 0, 0, 0
			for _, sp := range withEngine {
				total += sp.slots
				used += sp.busy
				ahead += max(sp.slots-sp.busy, 0)
			}
			if snapshot.ranks[q.task] == 1 && len(withEngine) == 1 && total == 1 && withEngine[0].holder != "" {
				out[q.task] = fmt.Sprintf("槽位已满（1/1），等 %s 运行结束释放槽位", withEngine[0].holder)
			} else if ahead > 0 {
				out[q.task] = fmt.Sprintf("槽位已用 %d/%d，前面的任务预计占用 %d 个，等待槽位空出", used, total, ahead)
			} else {
				out[q.task] = fmt.Sprintf("槽位已满（%d/%d），等待槽位空出", used, total)
			}
			// Slots reserved for earlier queued work aren't occupied yet.
			if ahead == 0 {
				text := fmt.Sprintf("%s 的槽位已满（%d/%d），我等槽位空出后再安排", q.task, used, total)
				if len(withEngine) == 1 && total == 1 && withEngine[0].holder != "" {
					text = fmt.Sprintf("槽位已满（1/1），我等 %s 释放槽位后再安排 %s", withEngine[0].holder, q.task)
				}
				snapshot.notices = append(snapshot.notices, waitNotice{"slots", chatLine{TaskID: q.task, Text: text}})
			}
			continue
		}
		free.free--
		out[q.task] = "马上开始"
	}

	// Ready tasks with nothing queued or running would wait forever; Sweep queues a run for them.
	rows, err = tx.Query(`SELECT id FROM tasks t WHERE project_id=? AND state='ready'
		AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('queued','running'))`, projectID)
	if err == nil {
		for rows.Next() {
			var id string
			rows.Scan(&id)
			out[id] = "没有排队中的运行，马上重新排队"
		}
		rows.Close()
	}
	return snapshot
}

func (w waitSnapshot) apply(t *model.Task) {
	t.QueueWait = w.blocked[t.ID]
	t.QueueReason = w.order[t.ID]
	t.QueueRank = w.ranks[t.ID]
	t.Waiting = w.reasons[t.ID]
	t.QuotaTarget = w.targets[t.ID]
	if f := w.failures[t.ID]; f != "" {
		t.EngineFailure = f
	}
}

func (s *Store) fillWaiting(projectID string, tasks []model.Task) {
	s.ReadDB(context.Background(), "wait_reasons", projectID).fillWaiting(projectID, tasks)
}

func (s DBReader) fillWaiting(projectID string, tasks []model.Task) {
	w := s.waitReasons(projectID)
	for i := range tasks {
		w.apply(&tasks[i])
		s.refreshSuspension(&tasks[i])
	}
}

// requeueOrphans queues a run for ready tasks that have none (a lost update, an old bug): without it
// they would never be picked up.
func (s *Store) requeueOrphans(tx *sql.Tx, now int64) error {
	list, err := readyWithoutRun(tx, "")
	if err != nil {
		return err
	}
	for _, o := range list {
		if err := s.heal(tx, now, o.id, "任务已就绪，但没有排队或运行中的记录", func(f *flowTx, d diagnosis) error {
			bot := o.bot
			if agentRun(o.kind) && !f.t.BotPinned && !d.blocked {
				choice, err := f.availableBot(o.kind, bot)
				if err != nil {
					return err
				}
				if choice != "" {
					bot = choice
				}
			}
			if err := queueRun(tx, now, o.id, initialRunKind(o.kind), bot, 1); err != nil {
				return err
			}
			var run string
			if err := tx.QueryRow("SELECT id FROM runs WHERE task_id=? AND state='queued'", o.id).Scan(&run); err != nil {
				return err
			}
			if bot != o.bot {
				if err := f.assignQueued(run, bot); err != nil {
					return err
				}
			}
			text := "我已按原顺序给 " + o.id + " 补排了运行"
			if bot != "" {
				text += "，交给 " + at(tx, bot, "原 bot") + " 接续"
			}
			return f.healed(d, run, text, bot)
		}); err != nil {
			return err
		}
	}

	return nil
}

// slotRuns lists what is running on a space: one entry per occupied slot.
func (s *Store) slotRuns(spaceID string) ([]model.SlotRun, error) {
	return s.ReadDB(context.Background(), "space_runs", spaceID).slotRuns(spaceID)
}

func (s DBReader) slotRuns(spaceID string) ([]model.SlotRun, error) {
	rows, err := s.query(`SELECT r.id, r.task_id, COALESCE(p.id,''), COALESCE(p.name,''), COALESCE(t.title,''), r.kind, r.started, r.heartbeat,
		CASE WHEN r.kind='integrate' THEN '' ELSE COALESCE(b.name,'') END,
		CASE WHEN r.kind='integrate' THEN '' ELSE COALESCE(NULLIF(r.bot_id,''),t.bot_id,'') END FROM runs r
		LEFT JOIN tasks t ON t.id=r.task_id LEFT JOIN projects p ON p.id=t.project_id AND t.project_id<>'' AND p.`+realProject+`
		LEFT JOIN bots b ON b.id=r.bot_id AND b.enabled AND NOT b.deleted
		WHERE r.space_id=? AND (`+liveRun+` OR r.state='running' AND t.id IS NULL) ORDER BY r.started`, spaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.SlotRun{}
	now := s.now()
	for rows.Next() {
		var r model.SlotRun
		var heartbeat int64
		if err := rows.Scan(&r.RunID, &r.TaskID, &r.ProjectID, &r.ProjectName, &r.Title, &r.Kind, &r.StartedAt, &heartbeat, &r.Bot, &r.BotID); err != nil {
			return nil, err
		}
		// T-744: the project comes from the run's task. A run whose task is missing, or whose task's project
		// is empty or gone, still holds its slot here and is listed with an unknown project, not "" or dropped.
		r.ProjectKnown = r.ProjectID != ""
		if !r.ProjectKnown {
			r.ProjectName = model.UnknownProject
		} else if r.ProjectName == "" {
			r.ProjectName = r.ProjectID
		}
		// Last activity: the last log line (the log file's time), else the start.
		r.LastActivity = r.StartedAt
		if fi, err := os.Stat(s.logPath(r.RunID)); err == nil && fi.ModTime().UnixMilli() > r.LastActivity {
			r.LastActivity = fi.ModTime().UnixMilli()
		}
		r.Stalled = now-r.LastActivity > RunStalledAfter.Milliseconds() || now-heartbeat > RunLostAfter.Milliseconds()/2
		out = append(out, r)
	}
	return out, rows.Err()
}

type queuedRun struct {
	retryAt                                                     int64
	retryLabel                                                  string
	task, kind, deps, areas, files, size, engine, fallback, bot string
	pinned, manual                                              bool
	priority, parent, owner                                     string
	step                                                        int
	apiInstance                                                 int64 // T-266: the instance the task is pinned to
	prototype, branch                                           string
	queuedAt                                                    int64 // ms; bounds overlap waits (flow.OverlapPatience)
}

func queuedRuns(tx *sql.Tx, projectID string) ([]queuedRun, error) {
	rows, err := tx.Query(`SELECT coalesce(json_extract(nullif(r.result,''),'$.retryAt'),0),r.summary,r.task_id, r.kind, t.deps, t.areas, t.changed_files, t.size, COALESCE(b.engine_key,''), COALESCE(b.fallback_engine,''), r.bot_id, (t.bot_pinned OR r.repair OR json_extract(nullif(r.result,''),'$.transientCount') IS NOT NULL),
			t.priority, t.parent_id, t.bot_id, t.queue_manual, CASE WHEN t.parent_id<>'' THEN
			(SELECT COUNT(*) FROM tasks sibling WHERE sibling.parent_id=t.parent_id AND sibling.rowid<=t.rowid) ELSE 0 END, t.api_instance_id, t.prototype_id, t.branch, r.created
		FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN bots b ON b.id=r.bot_id AND b.enabled AND NOT b.deleted
		WHERE r.state='queued' AND r.cancel=0 AND (`+runnableTaskState+`) AND t.project_id=?
			AND NOT EXISTS (SELECT 1 FROM runs r2 WHERE r2.task_id=r.task_id AND r2.state='running')
		ORDER BY `+dispatchOrder, projectID)
	if err != nil {
		return nil, err
	}
	var queued []queuedRun
	for rows.Next() {
		var q queuedRun
		if err := rows.Scan(&q.retryAt, &q.retryLabel, &q.task, &q.kind, &q.deps, &q.areas, &q.files, &q.size, &q.engine, &q.fallback, &q.bot, &q.pinned, &q.priority, &q.parent, &q.owner, &q.manual, &q.step, &q.apiInstance, &q.prototype, &q.branch, &q.queuedAt); err != nil {
			rows.Close()
			return nil, err
		}
		if agentRun(q.kind) {
			// T-266: a task pinned to an API engine instance waits for that instance (see nextRun).
			q.engine, q.fallback = pinAPIKey(q.engine, q.apiInstance), pinAPIKey(q.fallback, q.apiInstance)
		}
		queued = append(queued, q)
	}
	rows.Close()

	return queued, rows.Err()
}
