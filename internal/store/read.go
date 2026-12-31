package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
)

func decodeJSON[T any](raw string, into *T) {
	if raw == "" {
		return
	}
	_ = json.Unmarshal([]byte(raw), into)
}

func encodeJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// ---------- projects ----------

func (s *Store) Projects() ([]model.Project, error) {
	return s.ReadDB(context.Background(), "projects", "").Projects()
}

func (s DBReader) Projects() ([]model.Project, error) {
	rows, err := s.query("SELECT id,name,repo,target_branch,target_prev,target_changed,settings FROM projects WHERE " + realProject + " ORDER BY created, id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Project{}
	for rows.Next() {
		var p model.Project
		var settings string
		if err := rows.Scan(&p.ID, &p.Name, &p.Repo, &p.TargetBranch, &p.TargetPrev, &p.TargetChanged, &settings); err != nil {
			return nil, err
		}
		decodeJSON(settings, &p.Settings)
		p.Settings.DesignMode = p.Settings.EffectiveDesignMode()
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) Project(id string) (*model.Project, error) {
	return s.ReadDB(context.Background(), "project", id).Project(id)
}

func (s DBReader) Project(id string) (*model.Project, error) {
	if id == UnknownProject {
		return nil, notFound("project", id)
	}
	var p model.Project
	var settings string
	err := s.scan("SELECT id,name,repo,target_branch,target_prev,target_changed,settings FROM projects WHERE id=?", []any{id}, &p.ID, &p.Name, &p.Repo, &p.TargetBranch, &p.TargetPrev, &p.TargetChanged, &settings)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("project", id)
	}
	if err != nil {
		return nil, err
	}
	decodeJSON(settings, &p.Settings)
	p.Settings.DesignMode = p.Settings.EffectiveDesignMode()
	return &p, nil
}

// ---------- bots ----------

const botCols = "id,project_id,role,name,engine,model,space_id,status,current_task_id,activity,last_seen,cost_today,enabled,avatar,engine_key,fallback_engine"

// botReadCols are botCols plus the columns that are never written on insert.
const botReadCols = botCols + `,deleted,levels,tiers,
	COALESCE((SELECT id FROM spaces WHERE id=bots.engine_space_id),''),
	COALESCE((SELECT name FROM spaces WHERE id=bots.engine_space_id),''),
	COALESCE((SELECT state='online' FROM spaces WHERE id=bots.engine_space_id),0)`

func scanBot(sc interface{ Scan(...any) error }) (model.Bot, error) {
	var b model.Bot
	var avatar, levels, tiers string
	var binding model.BotEngineBinding
	var online bool
	err := sc.Scan(&b.ID, &b.ProjectID, &b.Role, &b.Name, &b.Engine, &b.Model, &b.SpaceID, &b.Status, &b.CurrentTaskID, &b.Activity, &b.LastSeen, &b.CostToday, &b.Enabled, &avatar, &b.EngineKey, &b.FallbackEngine, &b.Deleted, &levels, &tiers, &binding.SpaceID, &binding.SpaceName, &online)
	if binding.SpaceID != "" && (b.EngineKey != "" || b.Engine != "") {
		binding.EngineKey, binding.EngineName, binding.Available = b.EngineKey, b.Engine, online
		b.EngineBinding = &binding
	}
	b.Tiers = map[string]model.ModelTier{}
	decodeJSON(tiers, &b.Tiers)
	if b.Tiers == nil {
		b.Tiers = map[string]model.ModelTier{}
	}
	decodeJSON(avatar, &b.Avatar)
	b.Levels = []string{}
	decodeJSON(levels, &b.Levels)
	if b.Levels == nil {
		b.Levels = []string{}
	}
	return b, err
}

// Bots lists a project's team (bots not deleted), or every team when projectID is empty.
func (s *Store) Bots(projectID string) ([]model.Bot, error) { return s.bots(projectID, false) }

// BotsOnRecord also lists deleted bots, so tasks, runs and messages that name them can still show them.
// Callers that show the team filter on Deleted.
func (s *Store) BotsOnRecord(projectID string) ([]model.Bot, error) { return s.bots(projectID, true) }

func (s *Store) bots(projectID string, withDeleted bool) ([]model.Bot, error) {
	q := "SELECT " + botReadCols + " FROM bots WHERE 1=1"
	args := []any{}
	if !withDeleted {
		q += " AND deleted=0"
	}
	if projectID != "" {
		q += " AND project_id=?"
		args = append(args, projectID)
	}
	rows, err := s.db.Query(q+" ORDER BY project_id, position, id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Bot{}
	for rows.Next() {
		b, err := scanBot(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for i := range out {
		s.fillEngineBinding(&out[i])
	}
	return out, nil
}

func (s *Store) Bot(id string) (*model.Bot, error) {
	b, err := scanBot(s.db.QueryRow("SELECT "+botReadCols+" FROM bots WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("bot", id)
	}
	if err != nil {
		return nil, err
	}
	s.fillEngineBinding(&b)
	return &b, nil
}

// ---------- tasks and runs ----------

const taskCols = "id,project_id,kind,title,state,parked_reason,bot_id,criteria,deps,rework_count,branch,milestone,prototype_id,summary,flags,updated,brief,areas,last_report,checks"

// taskReadCols are taskCols plus the columns set by the database on insert (target_branch: see schema v11)
// plus the queue, labels, parent, and design metadata.
const taskReadCols = taskMetaCols + queuePosCol + taskTailCols

const (
	taskMetaCols = taskCols + ",target_branch,priority,size,labels,parent_id,module,bot_pinned,"
	taskTailCols = `,design_reason,design_skip,
 CASE WHEN state IN ('parked','verifying') THEN coalesce((SELECT kind FROM runs WHERE task_id=tasks.id ORDER BY rowid DESC LIMIT 1),'') ELSE '' END,
 coalesce((SELECT bot_id FROM runs WHERE task_id=tasks.id AND state IN ('queued','running') ORDER BY rowid DESC LIMIT 1),''),
 coalesce((SELECT kind FROM runs WHERE task_id=tasks.id AND state IN ('queued','running') ORDER BY rowid DESC LIMIT 1),''),
 (SELECT json_group_array(json(record) ORDER BY rowid) FROM step_skips WHERE task_id=tasks.id),
 CASE WHEN state='done' THEN coalesce((
   SELECT result FROM runs WHERE task_id=tasks.id AND kind='integrate' AND state='succeeded'
     AND CASE WHEN json_valid(result) THEN json_type(result,'$.merged')='true' END
   ORDER BY ended DESC, rowid DESC LIMIT 1
 ),'') ELSE '' END,
 CASE WHEN kind='parent' AND state NOT IN ('done','canceled') THEN CASE
   WHEN EXISTS (SELECT 1 FROM tasks child WHERE child.parent_id=tasks.id AND child.project_id=tasks.project_id
     AND child.state IN ('designing','contracting','developing','verifying','integrating','investigating')) THEN 'running'
   WHEN EXISTS (SELECT 1 FROM tasks child WHERE child.parent_id=tasks.id AND child.project_id=tasks.project_id)
     AND NOT EXISTS (SELECT 1 FROM tasks child WHERE child.parent_id=tasks.id AND child.project_id=tasks.project_id
       AND child.state NOT IN ('triage','ready')) THEN 'queued'
   ELSE '' END ELSE '' END`
	// taskListCols reads the raw queue_pos instead of queuePosCol: a whole project's list ranks its open
	// tasks in Go (rankQueue) rather than counting the tasks ahead of each one in SQL, which grows with
	// open tasks × project tasks.
	taskListCols = taskMetaCols + "queue_pos" + taskTailCols
)

// rankQueue turns raw queue_pos values into queue places, the same order queuePosCol uses: open tasks
// (not parents, not done or canceled) by queue_pos then id, from 1; everything else 0.
func rankQueue(tasks []model.Task) {
	open := make([]int, 0, len(tasks))
	for i := range tasks {
		t := &tasks[i]
		if t.Kind == "parent" || t.State == "done" || t.State == "canceled" {
			t.QueuePos = 0
			continue
		}
		open = append(open, i)
	}
	sort.Slice(open, func(a, b int) bool {
		x, y := &tasks[open[a]], &tasks[open[b]]
		if x.QueuePos != y.QueuePos {
			return x.QueuePos < y.QueuePos
		}
		return x.ID < y.ID
	})
	for place, i := range open {
		tasks[i].QueuePos = place + 1
	}
}

// A no-op integration also reports merged=true, but its SHA is just the
// target tip. Only the squash path emitted this success summary historically.
func readMergedCommit(t *model.Task, result string) {
	var r RunResult
	if json.Unmarshal([]byte(result), &r) != nil || !r.Merged || r.Outcome != "succeeded" ||
		!strings.HasPrefix(r.Summary, "已压缩合并到 ") || r.MergeSHA != r.HeadSHA || r.MergeSHA == r.BaseSHA {
		return
	}
	sha := r.MergeSHA
	if len(sha) != 40 || strings.Trim(sha, "0") == "" {
		return
	}
	if _, err := hex.DecodeString(sha); err != nil {
		return
	}
	t.CommitSHA, t.Pushed = sha, true
	if r.PushedAt > 0 {
		t.PushedAt = r.PushedAt
	}
}

func scanTask(sc interface{ Scan(...any) error }) (model.Task, error) {
	var t model.Task
	var criteria, deps, flags, areas, checks, labels, skip, history, merge string
	err := sc.Scan(&t.ID, &t.ProjectID, &t.Kind, &t.Title, &t.State, &t.ParkedReason, &t.BotID, &criteria, &deps, &t.ReworkCount, &t.Branch, &t.Milestone, &t.PrototypeID, &t.Summary, &flags, &t.UpdatedAt, &t.Brief, &areas, &t.LastReport, &checks, &t.TargetBranch, &t.Priority, &t.Size, &labels, &t.ParentID, &t.Module, &t.BotPinned, &t.QueuePos, &t.DesignReason, &skip, &t.CurrentRunKind, &t.RunBotID, &t.RunKind, &history, &merge, &t.ParentActivity)
	if merge != "" {
		readMergedCommit(&t, merge)
	}
	decodeJSON(history, &t.StepSkips)
	t.SkipReason = planSkip(&t).reason
	t.CanSkip = t.SkipReason == ""
	t.Criteria, t.Deps, t.Flags, t.Areas, t.Checks, t.Labels = []model.Criterion{}, []string{}, []string{}, []string{}, []model.Check{}, []string{}
	decodeJSON(labels, &t.Labels)
	if t.Labels == nil {
		t.Labels = []string{}
	}
	if skip != "" {
		t.DesignSkip = &model.DesignSkip{}
		decodeJSON(skip, t.DesignSkip)
	}
	decodeJSON(checks, &t.Checks)
	decodeJSON(areas, &t.Areas)
	decodeJSON(criteria, &t.Criteria)
	decodeJSON(deps, &t.Deps)
	decodeJSON(flags, &t.Flags)
	t.Flags = slices.DeleteFunc(t.Flags, func(f string) bool { return f == manualPlatform })
	return t, err
}

func (s *Store) Tasks(projectID string) ([]model.Task, error) {
	return s.ReadDB(context.Background(), "task_list", projectID).Tasks(projectID)
}

func (s DBReader) Tasks(projectID string) ([]model.Task, error) {
	rows, err := s.query("SELECT "+taskListCols+" FROM tasks WHERE project_id=? ORDER BY updated DESC", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Task{}
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	rankQueue(out)
	s.fillWaiting(projectID, out)
	for i := range out {
		out[i].SkipDesign = designGate(&out[i], out)
	}
	return out, nil
}

func (s *Store) Task(id string) (*model.Task, error) {
	return s.ReadDB(context.Background(), "task_detail", id).Task(id)
}

func (s DBReader) Task(id string) (_ *model.Task, err error) {
	// A verification can finish while the detail is assembled. Read its result
	// and the task's criteria and last report from the same snapshot.
	tx, finish, err := s.begin()
	if err != nil {
		return nil, err
	}
	defer func() { finish(err) }()
	t, err := scanTask(tx.QueryRow("SELECT "+taskReadCols+" FROM tasks WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("task", id)
	}
	if err != nil {
		return nil, err
	}
	related, err := s.designRelated(tx, &t)
	if err != nil {
		return nil, err
	}
	t.SkipDesign = designGate(&t, related)
	s.waitReasonsTx(tx, t.ProjectID).apply(&t)
	t.AcceptanceResult = s.readAcceptance(tx, t.ID)
	t.CriteriaChanges, err = readCriteriaChanges(tx, t.ID)
	if err != nil {
		return nil, err
	}
	if t.Kind == "plan" {
		if t.PlanRounds, err = planRounds(tx, t.ID); err != nil {
			return nil, err
		}
		if n := len(t.PlanRounds); n > 0 {
			latest := t.PlanRounds[n-1]
			t.Plan = &latest
			t.Plan.History = t.PlanRounds[: n-1 : n-1]
			if t.Plan.Answers, err = planAnswers(tx, t.ID); err != nil {
				return nil, err
			}
			if t.State == "awaiting_approval" {
				t.Plan.Approval = planApproval(t.Plan, t.Plan.Answers)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	finish(nil)
	s.refreshSuspension(&t)
	return &t, nil
}

type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
}

// designRelated loads the tasks a design gate looks at: the task's dependencies (its design task) and
// the tasks that depend on it (the dev task waiting for a design task).
func (s *Store) designRelated(q querier, t *model.Task) ([]model.Task, error) {
	if t.Kind != "dev" && t.Kind != "design" {
		return nil, nil
	}
	rows, err := q.Query("SELECT "+taskReadCols+" FROM tasks WHERE project_id=? AND (id IN (SELECT value FROM json_each(?)) OR deps LIKE ?)",
		t.ProjectID, encodeJSON(t.Deps), `%"`+t.ID+`"%`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.Task
	for rows.Next() {
		r, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// designGate works out whether the task's design stage can be skipped now (flow.SkipDesign). A dev task
// looks at the design task among its dependencies; a design task at the dev task waiting for it. Once
// skipped, the link is gone from the dependencies and the skip record answers instead. Nil when the task
// has no design stage at all.
func designGate(t *model.Task, related []model.Task) *model.SkipDesignGate {
	var dev, design *model.Task
	switch t.Kind {
	case "dev":
		dev = t
		for i := range related {
			r := &related[i]
			if r.Kind == "design" && contains(t.Deps, r.ID) && (design == nil || !isOpen(design.State)) {
				design = r
			}
		}
	case "design":
		design = t
		for i := range related {
			r := &related[i]
			if r.Kind == "dev" && contains(r.Deps, t.ID) && (dev == nil || !isOpen(dev.State)) {
				dev = r
			}
		}
	}
	if dev == nil || design == nil {
		if t.DesignSkip != nil {
			return &model.SkipDesignGate{DesignTask: t.DesignSkip.DesignTask, DevTask: t.DesignSkip.DevTask, Reason: "已经跳过了设计"}
		}
		return nil
	}
	ok, why := flow.SkipDesign(dev.State, design.State)
	return &model.SkipDesignGate{DesignTask: design.ID, DevTask: dev.ID, Allowed: ok, Reason: why}
}

func isOpen(state string) bool { return state != "done" && state != "canceled" }

func (s *Store) Runs(taskID string) ([]model.Run, error) {
	rows, err := s.db.Query("SELECT id,task_id,kind,bot_id,space_id,engine,state,CASE WHEN started=0 THEN created ELSE started END AS st,ended,summary,minutes,cost,coalesce((SELECT record FROM step_skips WHERE run_id=runs.id ORDER BY rowid DESC LIMIT 1),'') FROM runs WHERE task_id=? ORDER BY st DESC, id DESC", taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Run{}
	for rows.Next() {
		var r model.Run
		var skip string
		var cost sql.NullFloat64
		if err := rows.Scan(&r.ID, &r.TaskID, &r.Kind, &r.BotID, &r.SpaceID, &r.Engine, &r.State, &r.StartedAt, &r.EndedAt, &r.Summary, &r.Minutes, &cost, &skip); err != nil {
			return nil, err
		}
		if skip != "" {
			decodeJSON(skip, &r.StepSkip)
		}
		if cost.Valid {
			r.Cost = &cost.Float64
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	usage, _, err := s.runUsages([]string{taskID})
	if err != nil {
		return nil, err
	}
	for i := range out {
		if u, ok := usage[out[i].ID]; ok {
			out[i].Usage = &u
		}
	}
	// The patrol's findings go with the run they were found on (T-154).
	found, err := s.TaskAnomalies(taskID)
	if err != nil {
		return nil, err
	}
	for _, a := range found {
		for i := range out {
			if out[i].ID == a.RunID {
				out[i].Anomalies = append(out[i].Anomalies, a)
			}
		}
	}
	return out, nil
}

// ---------- spaces ----------

func (s *Store) Spaces() ([]model.Space, error) {
	return s.ReadDB(context.Background(), "spaces", "").Spaces()
}

func (s DBReader) Spaces() ([]model.Space, error) { return s.spaces("") }

// spaces lists every space; an engine's AffectedCount counts the tasks of one project, or of all when
// project is "". Project and bot slot shares use the scheduler's per-space plan.
func (s DBReader) spaces(project string) ([]model.Space, error) {
	rows, err := s.query("SELECT id,name,state,last_seen,labels,slots,heavy_runs,cpu,memory,detected,COALESCE(version,'') FROM spaces ORDER BY name")
	if err != nil {
		return nil, err
	}
	out := []model.Space{}
	for rows.Next() {
		var sp model.Space
		var labels, detected string
		if err := rows.Scan(&sp.ID, &sp.Name, &sp.State, &sp.LastSeen, &labels, &sp.Slots, &sp.HeavyRuns, &sp.CPU, &sp.Memory, &detected, &sp.Version); err != nil {
			rows.Close()
			return nil, err
		}
		var det Detected
		decodeJSON(detected, &det)
		sp.MaxSlots, sp.RecommendedSlots = SlotLimits(det)
		sp.Labels, sp.Engines, sp.Projects = []string{}, []model.EngineState{}, []string{}
		decodeJSON(labels, &sp.Labels)
		sp.Resources = det.Resources
		sp.DiskFreeBytes = det.DiskFreeBytes
		sp.WorkBytes, sp.RepoBytes = det.WorkBytes, det.RepoBytes
		sp.SelfUpdates = det.HasFeature(FeatureAutoUpdate)
		sp.AutoUpdate, sp.Updating, sp.UpdateError = det.AutoUpdate, det.Updating, det.UpdateError
		out = append(out, sp)
	}
	rows.Close()
	impact, err := s.engineImpact(project)
	if err != nil {
		return nil, err
	}
	for i := range out {
		sp := &out[i]
		if err := s.scan("SELECT "+liveRunsOnSpace("?"), []any{sp.ID}, &sp.SlotsUsed); err != nil {
			return nil, err
		}
		er, err := s.query(`SELECT e.engine,e.state,e.limited_until,e.utilization,e.limit_reason,e.limit_reset,e.limit_source,e.limit_source='quick_failure',
			e.limit_bot,coalesce(b.name,e.limit_bot),e.probe_at,e.probe_note
			FROM engine_accounts e LEFT JOIN bots b ON b.id=e.limit_bot WHERE e.space_id=? ORDER BY e.rowid`, sp.ID)
		if err != nil {
			return nil, err
		}
		for er.Next() {
			var e model.EngineState
			if err := er.Scan(&e.Name, &e.State, &e.Until, &e.Utilization, &e.LimitReason, &e.LimitReset, &e.LimitSource, &e.LocalPause,
				&e.LimitBot, &e.LimitBotName, &e.ProbeAt, &e.ProbeNote); err != nil {
				er.Close()
				return nil, err
			}
			if e.State == "limited" {
				e.AffectedCount = len(impact[engineKey{sp.ID, e.Name}])
			}
			sp.Engines = append(sp.Engines, e)
		}
		er.Close()
		history, err := s.query("SELECT engine,id,actor,at,canceled_by,canceled_at,local_pause FROM quota_resets WHERE space_id=? ORDER BY id DESC", sp.ID)
		if err != nil {
			return nil, err
		}
		for history.Next() {
			var name string
			var reset model.QuotaReset
			if err := history.Scan(&name, &reset.ID, &reset.User, &reset.At, &reset.CanceledBy, &reset.CanceledAt, &reset.LocalPause); err != nil {
				history.Close()
				return nil, err
			}
			for j := range sp.Engines {
				e := &sp.Engines[j]
				if e.Name == name {
					e.Resets = append(e.Resets, reset)
					break
				}
			}
		}
		if err := history.Err(); err != nil {
			return nil, err
		}
		pr, err := s.query("SELECT project_id FROM space_assignments WHERE space_id=? ORDER BY project_id", sp.ID)
		if err != nil {
			return nil, err
		}
		for pr.Next() {
			var p string
			pr.Scan(&p)
			sp.Projects = append(sp.Projects, p)
		}
		pr.Close()
		if sp.Running, err = s.slotRuns(sp.ID); err != nil {
			return nil, err
		}
		sp.RunningByProject = map[string]int{}
		for _, r := range sp.Running {
			switch {
			case !r.OccupiesWorkerSlot():
			case r.ProjectKnown:
				sp.RunningByProject[r.ProjectID]++
			default:
				sp.RunningUnknown++
			}
		}
	}
	s.fillSpaceShares(out)
	s.spaceMergeSlots(out)
	return out, nil
}

// ProjectSpaces is Spaces seen from one project: worker slots split into its own and others' (T-744),
// queues and affected tasks counted for it alone, and other projects' runs listed without saying which
// task they are (T-801) — the slot is taken, that is all this project needs to know.
func (s *Store) ProjectSpaces(projectID string) ([]model.Space, error) {
	spaces, err := s.ReadDB(context.Background(), "spaces", projectID).spaces(projectID)
	if err != nil {
		return nil, err
	}
	for i := range spaces {
		split := spaces[i].SlotsFor(projectID)
		spaces[i].ProjectSlots = &split
		scopeSpace(&spaces[i], projectID)
	}
	return spaces, nil
}

type engineKey struct{ space, engine string }

// engineImpact finds, per engine account, the open tasks that cannot be dispatched because the account is
// limited or locally paused (T-306): queued tasks the scheduler holds for it, and parked tasks whose last
// run was suspended on it. Same rules the task cards use (waitReasons and refreshSuspension).
// project "" counts every project's tasks.
func (s DBReader) engineImpact(project string) (map[engineKey]map[string]bool, error) {
	out := map[engineKey]map[string]bool{}
	add := func(spaceID, name, task string) {
		k := engineKey{spaceID, name}
		if out[k] == nil {
			out[k] = map[string]bool{}
		}
		out[k][task] = true
	}
	var limited bool
	if err := s.scan("SELECT EXISTS(SELECT 1 FROM engine_accounts WHERE state='limited')", nil, &limited); err != nil || !limited {
		return out, err
	}
	rows, err := s.query(`SELECT r.task_id, r.space_id, r.engine FROM runs r JOIN tasks t ON t.id=r.task_id
		JOIN engine_accounts e ON e.space_id=r.space_id AND e.engine=r.engine AND e.state='limited'
		WHERE t.state='parked' AND `+quotaWaitingRun+` AND NOT EXISTS(SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid)
		AND (?='' OR t.project_id=?)`, project, project)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var task, spaceID, name string
		if err := rows.Scan(&task, &spaceID, &name); err != nil {
			rows.Close()
			return nil, err
		}
		add(spaceID, name, task)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	projects, err := s.query(`SELECT DISTINCT project_id FROM tasks WHERE state NOT IN ('done','canceled','parked') AND kind<>'parent'
		AND (?='' OR project_id=?)`, project, project)
	if err != nil {
		return nil, err
	}
	var ids []string
	for projects.Next() {
		var id string
		projects.Scan(&id)
		ids = append(ids, id)
	}
	projects.Close()
	for _, id := range ids {
		for task, target := range s.waitReasons(id).targets {
			add(target.SpaceID, target.Name, task)
		}
	}
	return out, nil
}

// ---------- messages and conversations ----------

// UnknownProject is the project of a record whose owner cannot be found (T-755): its project, task, bot or
// space is gone or ambiguous. Such records are never put in a project's list. Project ids are lowercase
// slugs (CreateProject), so this can never name a real project.
const UnknownProject = "未知"

// realProject leaves out the reserved row tasks of unknown owner point at (schema v79). Every query that
// lists or walks the projects needs it.
const realProject = "id<>'" + UnknownProject + "'"

// ConversationProject is the project a conversation belongs to: "" for the cross-project inbox chat,
// UnknownProject when nothing owns it. It follows the same order as the messages_project trigger (v78).
func (s *Store) ConversationProject(conversationID string) string {
	return s.ReadDB(context.Background(), "conversation_project", conversationID).ConversationProject(conversationID)
}

func (s DBReader) ConversationProject(conversationID string) string {
	if conversationID == "inbox" {
		return ""
	}
	kind, rest, _ := strings.Cut(conversationID, ":")
	var q string
	switch kind {
	case "pm", "group":
		q = "SELECT id FROM projects WHERE id=?"
	case "task":
		q = "SELECT project_id FROM tasks WHERE id=?"
	case "bot":
		q = "SELECT project_id FROM bots WHERE id=?"
	case "space":
		q = "SELECT CASE WHEN count(*)=1 THEN min(project_id) END FROM space_assignments WHERE space_id=?"
	}
	var project sql.NullString
	if q == "" || rest == "" || s.scan(q, []any{rest}, &project) != nil || !project.Valid || project.String == "" {
		return UnknownProject
	}
	return project.String
}

// Messages returns a whole conversation, oldest first. The API reads pages (MessagesPage) instead.
func (s *Store) Messages(conversationID string) ([]model.Message, error) {
	return s.ReadDB(context.Background(), "messages", conversationID).Messages(conversationID)
}

func (s DBReader) Messages(conversationID string) ([]model.Message, error) {
	rows, err := s.query("SELECT "+messageColumns+" FROM messages WHERE conversation_id=? AND project_id=? ORDER BY at, seq",
		conversationID, s.ConversationProject(conversationID))
	if err != nil {
		return nil, err
	}
	return s.scanMessages(rows)
}

// Message page sizes for GET /conversations/{id}/messages.
const (
	DefaultMessagePage = 500
	MaxMessagePage     = 2000
)

// MessagesPage returns up to limit messages of a conversation, oldest first: the newest ones, or with
// before (a message ID) the ones just older than it. more reports that older messages remain.
func (s *Store) MessagesPage(conversationID string, limit int, before string) ([]model.Message, bool, error) {
	return s.ReadDB(context.Background(), "messages_page", conversationID).MessagesPage(conversationID, limit, before)
}

func (s DBReader) MessagesPage(conversationID string, limit int, before string) (msgs []model.Message, more bool, err error) {
	if limit <= 0 {
		limit = DefaultMessagePage
	}
	limit = min(limit, MaxMessagePage)
	// Only the messages of the conversation's own project (T-755): one stored under another project, or
	// whose owner is unknown, never shows here.
	project := s.ConversationProject(conversationID)
	q := "SELECT " + messageColumns + " FROM messages WHERE conversation_id=? AND project_id=?"
	args := []any{conversationID, project}
	if before != "" {
		var at, seq int64
		err := s.scan("SELECT at, seq FROM messages WHERE id=? AND conversation_id=? AND project_id=?", []any{before, conversationID, project}, &at, &seq)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, false, fail(400, "INVALID", "before: message %s is not in conversation %s", before, conversationID)
		}
		if err != nil {
			return nil, false, err
		}
		q += " AND (at<? OR (at=? AND seq<?))"
		args = append(args, at, at, seq)
	}
	rows, err := s.query(q+" ORDER BY at DESC, seq DESC LIMIT ?", append(args, limit+1)...)
	if err != nil {
		return nil, false, err
	}
	msgs, err = s.scanMessages(rows)
	if err != nil {
		return nil, false, err
	}
	if len(msgs) > limit {
		msgs, more = msgs[:limit], true
	}
	slices.Reverse(msgs)
	if project, ok := strings.CutPrefix(conversationID, "group:"); ok {
		s.designChatCards(project, msgs)
	}
	return msgs, more, nil
}

func (s *Store) scanMessages(rows *sql.Rows) ([]model.Message, error) {
	return s.ReadDB(context.Background(), "messages", "").scanMessages(rows)
}

func (s DBReader) scanMessages(rows dbRows) ([]model.Message, error) {
	defer rows.Close()
	out := []model.Message{}
	for rows.Next() {
		var m model.Message
		var body, replyTo string
		if err := rows.Scan(&m.ID, &m.ConversationID, &m.Author, &m.Kind, &m.At, &body, &replyTo); err != nil {
			return nil, err
		}
		m.Body = map[string]any{}
		decodeJSON(body, &m.Body)
		if replyTo != "" {
			m.Body["replyToMessageId"] = replyTo
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err := s.liveDevelopment(out); err != nil {
		return nil, err
	}
	sp := &speakers{scan: s.scan, seen: map[string]map[string]any{}}
	kept := out[:0]
	for i := range out {
		if !s.refreshAcceptanceMessage(&out[i]) {
			continue
		}
		s.expandImages(&out[i])
		voice(sp, &out[i])
		kept = append(kept, out[i])
	}
	return kept, nil
}

// refreshAcceptanceMessage keeps a live verification progress row's elapsed time up to date and hides
// any orphaned progress row whose run has already ended (lost, canceled, finished without cleanup).
func (s DBReader) refreshAcceptanceMessage(m *model.Message) bool {
	if m.Kind != "result" || m.Body["phase"] != "progress" {
		return true
	}
	acc, ok := m.Body["acceptanceResult"].(map[string]any)
	if !ok || acc["state"] != "running" {
		return true
	}
	if runID, _ := acc["runId"].(string); runID != "" {
		var state string
		if err := s.scan("SELECT state FROM runs WHERE id=?", []any{runID}, &state); err == nil && state != "running" && state != "queued" {
			return false
		}
	}
	if started, ok := acc["startedAt"].(float64); ok && started > 0 {
		elapsed := (s.now() - int64(started)) / 1000
		if elapsed < 0 {
			elapsed = 0
		}
		acc["elapsedSec"] = elapsed
	}
	return true
}

func (s *Store) lastMessage(conversationID, projectID string) (*model.Message, int64, error) {
	var m model.Message
	var body string
	var seq int64
	err := s.db.QueryRow("SELECT seq,id,conversation_id,author,kind,at,body FROM messages WHERE conversation_id=? AND project_id=? ORDER BY at DESC, seq DESC LIMIT 1", conversationID, projectID).Scan(&seq, &m.ID, &m.ConversationID, &m.Author, &m.Kind, &m.At, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	m.Body = map[string]any{}
	decodeJSON(body, &m.Body)
	return &m, seq, nil
}

func (s *Store) unread(conversationID, projectID string) (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE conversation_id=? AND project_id=? AND author<>'user' AND kind<>'event'
		AND seq > COALESCE((SELECT last_seq FROM reads WHERE conversation_id=?), 0)`, conversationID, projectID, conversationID).Scan(&n)
	return n, err
}

// MaxConversations caps the home list (GET /conversations without ?limit).
const MaxConversations = 200

// Conversations is the home list: the inbox, then each project's PM chat and group.
func (s *Store) Conversations() ([]model.Conversation, error) {
	return s.ConversationsN(MaxConversations)
}

// ConversationsN is the home list cut at limit entries (at most MaxConversations); later projects'
// chats are not read at all.
func (s *Store) ConversationsN(limit int) ([]model.Conversation, error) {
	return s.conversations("", limit)
}

// ProjectConversations is the home list of one project (GET /conversations?project=): the inbox entry
// counting only that project's items, then the project's PM chat and group. No other project's chat,
// preview or count is read.
func (s *Store) ProjectConversations(projectID string, limit int) ([]model.Conversation, error) {
	if projectID == "" || projectID == UnknownProject {
		return nil, fail(400, "INVALID", "project is required")
	}
	return s.conversations(projectID, limit)
}

// conversations builds the home list; project "" lists every project.
func (s *Store) conversations(project string, limit int) ([]model.Conversation, error) {
	if limit <= 0 || limit > MaxConversations {
		limit = MaxConversations
	}
	inbox, err := s.ReadDB(context.Background(), "inbox", project).inbox(project)
	if err != nil {
		return nil, err
	}
	bots, err := s.BotsOnRecord(project)
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	for _, b := range bots {
		names["bot:"+b.ID] = b.Name
		if b.Role == "pm" {
			names["pm@"+b.ProjectID] = b.Name
		}
	}
	preview := func(m *model.Message, projectID string) string {
		if m == nil {
			return ""
		}
		who := ""
		switch {
		case m.Author == "user":
			who = "你"
		case m.Author == "pm":
			who = names["pm@"+projectID]
		case m.Author == "inbox":
			who = "收件箱"
		case strings.HasPrefix(m.Author, "bot:"):
			who = names[m.Author]
		}
		text := previewText(m, names)
		if who == "" {
			return text
		}
		return who + "：" + text
	}

	out := []model.Conversation{}
	// The inbox chat speaks across projects; a project's list leaves its preview out.
	var last *model.Message
	if project == "" {
		if last, _, err = s.lastMessage("inbox", ""); err != nil {
			return nil, err
		}
	}
	pendingInbox := 0
	at := int64(0)
	if last != nil {
		at = last.At
	}
	for _, it := range inbox {
		if !it.Waiting {
			pendingInbox++
			at = max(at, it.At)
		}
	}
	out = append(out, model.Conversation{ID: "inbox", Kind: "inbox", Title: "收件箱", Preview: preview(last, ""), At: at, Pending: pendingInbox})

	var projects []model.Project
	if project == "" {
		projects, err = s.Projects()
	} else {
		var p *model.Project
		if p, err = s.Project(project); err == nil {
			projects = []model.Project{*p}
		}
	}
	if err != nil {
		return nil, err
	}
	for _, p := range projects {
		if len(out) >= limit {
			break
		}
		pending := 0
		for _, it := range inbox {
			if !it.Waiting && it.ProjectID == p.ID {
				pending++
			}
		}
		for _, kind := range []string{"pm", "group"} {
			id := kind + ":" + p.ID
			m, _, err := s.lastMessage(id, p.ID)
			if err != nil {
				return nil, err
			}
			unread, err := s.unread(id, p.ID)
			if err != nil {
				return nil, err
			}
			c := model.Conversation{ID: id, Kind: kind, ProjectID: p.ID, Title: p.Name, Preview: preview(m, p.ID), Unread: unread}
			if m != nil {
				c.At = m.At
			}
			if kind == "pm" {
				c.Pending = pending
			}
			out = append(out, c)
			if len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

func previewText(m *model.Message, names map[string]string) string {
	str := func(k string) string { v, _ := m.Body[k].(string); return v }
	switch m.Kind {
	case "text", "event":
		if n := len(ImageIDs(m.Body)); n > 0 {
			return strings.TrimSpace(ImagesNote(n) + " " + str("text"))
		}
		return str("text")
	case "result":
		return str("headline")
	case "decision":
		return str("question")
	case "prototype":
		if str("branch") != "" || str("commitSha") != "" {
			return fmt.Sprintf("设计第 %v 版", m.Body["version"])
		}
		return fmt.Sprintf("原型第 %v 版", m.Body["version"])
	case "dispatch_batch":
		items, _ := m.Body["items"].([]any)
		return fmt.Sprintf("本批派工 · %d 个任务", len(items))
	case "dispatch":
		return fmt.Sprintf("@%s %s 交给你", names["bot:"+firstNonEmpty(str("reassignedTo"), str("to"))], str("taskId"))
	case "progress":
		if done, _ := m.Body["done"].(bool); done {
			return str("summary")
		}
		if steps, ok := m.Body["steps"].([]any); ok {
			for _, st := range steps {
				if mm, ok := st.(map[string]any); ok && mm["state"] == "active" {
					return fmt.Sprint(mm["label"]) + "…"
				}
			}
		}
	}
	return ""
}

// ---------- inbox (derived) ----------

// Inbox lists what waits for the person across all projects. Items come from task, decision, debt,
// space and engine state; informational items can be dismissed.
func (s *Store) Inbox() ([]model.InboxItem, error) {
	return s.ReadDB(context.Background(), "inbox", "").Inbox()
}

func (s DBReader) Inbox() ([]model.InboxItem, error) { return s.inbox("") }

// InboxFor is the inbox of one project (GET /inbox?project=, T-755): every item comes from a query that
// carries the project id, so another project's tasks, decisions, knowledge, budget and debts never show.
// Space and quota items count when the space is assigned to the project.
func (s *Store) InboxFor(projectID string) ([]model.InboxItem, error) {
	return s.ReadDB(context.Background(), "inbox", projectID).InboxFor(projectID)
}

func (s DBReader) InboxFor(projectID string) ([]model.InboxItem, error) {
	if projectID == "" || projectID == UnknownProject {
		return nil, fail(400, "INVALID", "project is required")
	}
	return s.inbox(projectID)
}

// soleOwnedSpaces selects the spaces assigned to exactly one project, that project being the query's
// argument (T-755). A space shared by several projects, or assigned to none, has no project it can be told
// to belong to: its offline and quota alerts are 「未知」 and stay out of every project's inbox (they still
// show in the all-projects inbox).
const soleOwnedSpaces = `SELECT space_id FROM space_assignments GROUP BY space_id HAVING count(*)=1 AND min(project_id)=?`

// inbox lists the inbox of one project, or of every project when project is "".
func (s DBReader) inbox(project string) ([]model.InboxItem, error) {
	dismissed := map[string]bool{}
	rows, err := s.query("SELECT item_key FROM inbox_dismissed")
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var k string
		rows.Scan(&k)
		dismissed[k] = true
	}
	rows.Close()

	out := []model.InboxItem{}
	add := func(it model.InboxItem) {
		if !dismissed[it.ID] {
			out = append(out, it)
		}
	}

	tr, err := s.query("SELECT "+taskReadCols+" FROM tasks WHERE state IN ('awaiting_approval','awaiting_merge') AND NOT "+gateHeld+" AND NOT "+heldForPM+
		" AND (?='' OR project_id=?)", project, project)
	if err != nil {
		return nil, err
	}
	var waiting []model.Task
	for tr.Next() {
		t, err := scanTask(tr)
		if err != nil {
			tr.Close()
			return nil, err
		}
		waiting = append(waiting, t)
	}
	tr.Close()
	for _, t := range waiting {
		switch t.State {
		case "awaiting_approval":
			if t.PrototypeID == "" {
				continue
			}
			var html, protoBranch, protoCommit string
			s.scan("SELECT COALESCE(html_artifact,''), branch, commit_sha FROM prototypes WHERE id=?", []any{t.PrototypeID}, &html, &protoBranch, &protoCommit)
			if html == "" && (protoBranch != "" || protoCommit != "") {
				add(model.InboxItem{ID: "prototype:" + t.ID, Kind: "prototype", ProjectID: t.ProjectID, TaskID: t.ID, Title: t.ID + " " + t.Title + "（设计）", Detail: firstNonEmpty(t.Summary, "设计等你确认，通过后开发会在此分支上继续"), At: t.UpdatedAt,
					Actions: []model.Action{{ID: "view", Label: "查看设计"}, {ID: "approve", Label: "通过", Primary: true}}})
			} else {
				add(model.InboxItem{ID: "prototype:" + t.ID, Kind: "prototype", ProjectID: t.ProjectID, TaskID: t.ID, PrototypeID: t.PrototypeID, Title: t.ID + " " + t.Title + "（原型）", Detail: "原型等你确认，通过后才开始开发", At: t.UpdatedAt,
					Actions: []model.Action{{ID: "view", Label: "查看原型"}, {ID: "approve", Label: "通过", Primary: true}}})
			}
		case "awaiting_merge":
			detail := t.Summary
			if n := len(t.StepSkips); n > 0 && t.StepSkips[n-1].At == t.UpdatedAt {
				rec := t.StepSkips[n-1]
				detail = "已跳过" + rec.Step + "，" + rec.Next
			} else if detail == "" {
				detail = "验收已通过，等你合并"
			}
			add(model.InboxItem{ID: "merge:" + t.ID, Kind: "merge", ProjectID: t.ProjectID, TaskID: t.ID, Title: t.ID + " " + t.Title, Detail: detail, At: t.UpdatedAt,
				Actions: []model.Action{{ID: "view", Label: "看证据"}, {ID: "merge", Label: "合并", Primary: true}}})
		}
	}

	decisions, err := s.DecisionsFor(project, "open")
	if err != nil {
		return nil, err
	}
	cards, err := s.decisionCards(project)
	if err != nil {
		return nil, err
	}
	for _, d := range decisions {
		it := model.InboxItem{ID: "decision:" + d.ID, Kind: "decision", DecisionKind: d.Kind, ProjectID: d.ProjectID, TaskID: d.TaskID, Title: d.Question, At: d.CreatedAt}
		card := cards[decisionKey{d.ProjectID, d.ID}]
		if it.Source, err = s.decisionSource(d, card); err != nil {
			return nil, err
		}
		it.Decision = inboxDecision(d, card)
		for _, o := range d.Options {
			if o.Recommended {
				it.Detail = "推荐：" + o.Label + "。" + o.Detail
			}
		}
		if d.AutoAt > 0 {
			it.AutoAt = d.AutoAt
			it.Detail = strings.TrimSpace(it.Detail + " " + atBeijing(d.AutoAt, "01-02 15:04") + " 前没回复就按推荐执行，之后可以撤回。")
		}
		// Keep the recommended and last options, plus the explicit step skip.
		if d.Kind == decisionInvestigationProposal {
			for _, o := range d.Options {
				it.Actions = append(it.Actions, model.Action{ID: o.ID, Label: o.Label, Primary: o.ID == investigationProposalDecline})
			}
		} else if n := len(d.Options); n > 0 {
			lastOpt := d.Options[n-1]
			for _, o := range d.Options {
				if o.ID == "skip" && o.ID != lastOpt.ID {
					it.Actions = append(it.Actions, model.Action{ID: o.ID, Label: o.Label})
				}
			}
			for _, o := range d.Options {
				if o.Recommended && o.ID != lastOpt.ID {
					it.Actions = append(it.Actions, model.Action{ID: lastOpt.ID, Label: lastOpt.Label}, model.Action{ID: o.ID, Label: o.Label, Primary: true})
				}
			}
			if len(it.Actions) == 0 {
				it.Actions = append(it.Actions, model.Action{ID: lastOpt.ID, Label: lastOpt.Label, Primary: true})
			}
		}
		add(it)
	}

	blocked, err := s.blockedInbox(decisions, dismissed, project)
	if err != nil {
		return nil, err
	}
	out = append(out, blocked...)

	sr, err := s.query(`SELECT id, name, last_seen, (SELECT COUNT(*) FROM space_assignments a WHERE a.space_id=spaces.id) FROM spaces WHERE state='offline'
		AND (?='' OR id IN (`+soleOwnedSpaces+`))`, project, project)
	if err != nil {
		return nil, err
	}
	for sr.Next() {
		var id, name string
		var lastSeen int64
		var assigned int
		sr.Scan(&id, &name, &lastSeen, &assigned)
		detail := "没有分配给任何项目，不影响任务"
		if assigned > 0 {
			detail = "分配给它的任务会改派到其他在线空间"
		}
		add(model.InboxItem{ID: "space:" + id, Kind: "space", Title: name + " 离线", Detail: detail, At: lastSeen,
			Actions: []model.Action{{ID: "disable", Label: "停用"}, {ID: "ok", Label: "知道了", Primary: true}}})
	}
	sr.Close()

	// Projects that used up today's budget: new agent work pauses until tomorrow or a higher budget.
	projects, err := s.Projects()
	if project != "" {
		var p *model.Project
		if p, err = s.Project(project); err == nil {
			projects = []model.Project{*p}
		}
	}
	if err == nil {
		day := s.day(s.now())
		for _, p := range projects {
			if p.Settings.DailyBudget <= 0 {
				continue
			}
			tx, finish, err := s.begin()
			if err != nil {
				return nil, err
			}
			sp, err := readSpend(tx, p.ID, day)
			finish(err)
			if err == nil && sp.Cost >= p.Settings.DailyBudget {
				add(model.InboxItem{ID: "budget:" + p.ID + ":" + day, Kind: "budget", ProjectID: p.ID, Title: p.Name + " 今天的预算用完了",
					Detail: fmt.Sprintf("已用 %s / 预算 %s。新的开发和设计先暂停，验收和合并照常；明天自动恢复，也可以在项目设置里提高预算", money(sp.Cost), money(p.Settings.DailyBudget)), At: s.now(),
					Actions: []model.Action{{ID: "settings", Label: "提高预算"}, {ID: "ok", Label: "明天再说", Primary: true}}})
			}
		}
	}

	if props, err := s.ProposalsFor(project, "open"); err == nil {
		for _, p := range props {
			who := map[string]string{"pm": "PM", "design": "设计 bot", "person": "你"}[p.Source]
			add(model.InboxItem{ID: "knowledge:" + p.ID, Kind: "knowledge", ProjectID: p.ProjectID, ProposalID: p.ID,
				Title:  fmt.Sprintf("%s提议新%s：%s", firstNonEmpty(who, p.Source), p.Kind, truncate(p.Title, 40)),
				Detail: firstNonEmpty(p.Reason, truncate(p.Content, 120)), At: p.Created,
				Actions: []model.Action{{ID: "reject", Label: "不要"}, {ID: "view", Label: "看内容"}, {ID: "approve", Label: "写入", Primary: true}}})
		}
	}

	debts, err := s.DebtsFor(project, "open")
	if err != nil {
		return nil, err
	}
	byProject := map[string][]model.Debt{}
	for _, d := range debts {
		byProject[d.ProjectID] = append(byProject[d.ProjectID], d)
	}
	for pid, ds := range byProject {
		texts := make([]string, 0, len(ds))
		at := int64(0)
		for _, d := range ds {
			texts = append(texts, d.Text)
			at = max(at, d.CreatedAt)
		}
		add(model.InboxItem{ID: "debt:" + pid, Kind: "debt", ProjectID: pid, Title: fmt.Sprintf("%d 条欠账", len(ds)), Detail: strings.Join(texts, "；"), At: at,
			Actions: []model.Action{{ID: "later", Label: "稍后"}, {ID: "assign", Label: "派给 bot 补上", Primary: true}}})
	}

	read, err := s.inboxReads()
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Read = read[out[i].ID]
		if project != "" && out[i].ProjectID == "" {
			out[i].ProjectID = project // every query above carried the project: a space or quota item of a space only it owns
		}
	}

	order := map[string]int{"prototype": 0, "merge": 1, "decision": 2, "failure": 2, "knowledge": 3, "budget": 4, "quota": 5, "space": 6, "debt": 7}
	sort.SliceStable(out, func(i, j int) bool { return order[out[i].Kind] < order[out[j].Kind] })
	return out, nil
}

type decisionKey struct{ project, id string }

// decisionCards reads the chat cards of the open decisions of one project ("" for every project). A
// decision mirrored into another conversation keeps its first card, the one written with it.
func (s DBReader) decisionCards(project string) (map[decisionKey]*model.Message, error) {
	rows, err := s.query(`SELECT d.project_id, d.id, m.id, m.conversation_id, m.author, m.at, m.body FROM messages m
		JOIN decisions d ON d.id=json_extract(CASE WHEN json_valid(m.body) THEN m.body ELSE '{}' END,'$.decisionId')
			AND m.conversation_id IN ('pm:'||d.project_id,'group:'||d.project_id)
		WHERE m.kind='decision' AND d.state='open' AND (?='' OR d.project_id=?) ORDER BY m.at, m.seq`, project, project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cards := map[decisionKey]*model.Message{}
	about := map[string][]*model.Message{} // write-up message id -> the cards that ask about it
	for rows.Next() {
		var key decisionKey
		var body string
		m := &model.Message{Kind: "decision", Body: map[string]any{}}
		if err := rows.Scan(&key.project, &key.id, &m.ID, &m.ConversationID, &m.Author, &m.At, &body); err != nil {
			return nil, err
		}
		if cards[key] == nil {
			decodeJSON(body, &m.Body)
			cards[key] = m
			if id, _ := m.Body[decisionAboutKey].(string); id != "" {
				about[id] = append(about[id], m)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for id, asking := range about {
		var raw string
		err := s.scan("SELECT body FROM messages WHERE id=? AND conversation_id=?", []any{id, asking[0].ConversationID}, &raw)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		body := map[string]any{}
		decodeJSON(raw, &body)
		text, _ := body["text"].(string)
		detail, _ := body["detail"].(string)
		if text = strings.TrimSpace(text + "\n\n" + detail); text != "" {
			for _, m := range asking {
				m.Body["context"] = text
			}
		}
	}
	return cards, nil
}

// inboxDecision is the complete decision an inbox item shows: its chat card, however far back in the
// chat that is. A decision without a card (an imported one) is built from its own record and has no
// message id, so nothing links to a message that does not exist.
func inboxDecision(d model.Decision, card *model.Message) *model.Message {
	m := model.Message{ConversationID: "pm:" + d.ProjectID, Author: "pm", Kind: "decision", At: d.CreatedAt}
	body := map[string]any{}
	if card != nil {
		m = *card
		for k, v := range card.Body {
			body[k] = v
		}
	}
	body["decisionId"] = d.ID
	if q, _ := body["question"].(string); q == "" {
		body["question"] = d.Question
	}
	if _, ok := body["options"].([]any); !ok {
		body["options"] = append([]model.Option{}, d.Options...)
	}
	m.Body = body
	return &m
}

// decisionSource finds the message a suggestion or plan decision was raised from. The decision card
// (kind decision, body.decisionId) is written in the same transaction as the decision, in the project's
// PM chat or group; a plan's card names its draft (body.draftId), which may sit in either conversation.
// Follow those exact links instead of searching both conversations for the decision id, so a decision
// mirrored into the other conversation still opens where it was raised. Other decisions keep no source.
func (s DBReader) decisionSource(d model.Decision, card *model.Message) (*model.InboxSource, error) {
	if card == nil || d.Kind != decisionInvestigationProposal && d.Kind != "pm" {
		return nil, nil
	}
	if draft, _ := card.Body["draftId"].(string); draft != "" {
		var draftConv string
		err := s.scan("SELECT conversation_id FROM messages WHERE id=? AND conversation_id IN (?,?)", []any{draft, "pm:" + d.ProjectID, "group:" + d.ProjectID}, &draftConv)
		if err == nil {
			return &model.InboxSource{Kind: "plan", ConversationID: draftConv, MessageID: draft}, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	if d.Kind != decisionInvestigationProposal {
		return nil, nil // an ordinary PM question: not a suggestion or a plan
	}
	return &model.InboxSource{Kind: "proposal", ConversationID: card.ConversationID, MessageID: card.ID}, nil
}

// clock formats a moment as local HH:MM, the way people read reset times.
func (s *Store) clock(ms int64) string {
	return atBeijing(ms, "15:04")
}

func (s *Store) Decisions(state string) ([]model.Decision, error) {
	return s.ReadDB(context.Background(), "decisions", "").Decisions(state)
}

func (s DBReader) Decisions(state string) ([]model.Decision, error) { return s.DecisionsFor("", state) }

// DecisionsFor is Decisions of one project ("" for every project), filtered in SQL.
func (s *Store) DecisionsFor(projectID, state string) ([]model.Decision, error) {
	return s.ReadDB(context.Background(), "decisions", projectID).DecisionsFor(projectID, state)
}

func (s DBReader) DecisionsFor(projectID, state string) ([]model.Decision, error) {
	rows, err := s.query("SELECT id,project_id,task_id,question,options,recommendation,choice,state,created,kind,auto_at FROM decisions WHERE (state=? OR ?='') AND (?='' OR project_id=?) ORDER BY created", state, state, projectID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Decision{}
	for rows.Next() {
		var d model.Decision
		var opts string
		if err := rows.Scan(&d.ID, &d.ProjectID, &d.TaskID, &d.Question, &opts, &d.Recommendation, &d.Choice, &d.State, &d.CreatedAt, &d.Kind, &d.AutoAt); err != nil {
			return nil, err
		}
		decodeJSON(opts, &d.Options)
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) Debts(state string) ([]model.Debt, error) {
	return s.ReadDB(context.Background(), "debts", "").Debts(state)
}

func (s DBReader) Debts(state string) ([]model.Debt, error) { return s.DebtsFor("", state) }

// DebtsFor is Debts of one project ("" for every project), filtered in SQL.
func (s DBReader) DebtsFor(projectID, state string) ([]model.Debt, error) {
	rows, err := s.query("SELECT id,project_id,task_id,text,state,created FROM debts WHERE (state=? OR ?='') AND (?='' OR project_id=?) ORDER BY created", state, state, projectID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Debt{}
	for rows.Next() {
		var d model.Debt
		if err := rows.Scan(&d.ID, &d.ProjectID, &d.TaskID, &d.Text, &d.State, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// Present the original start announcement as a timer only while that exact run is active.
func (s DBReader) liveDevelopment(messages []model.Message) error {
	starts := map[string]*model.Message{}
	stops := map[string]map[string]any{}
	var ids []string
	for i := range messages {
		m := &messages[i]
		if id, ok := m.Body["devRunId"].(string); ok {
			starts[id] = m
			ids = append(ids, id)
		} else if d, ok := m.Body["development"].(map[string]any); ok && d["state"] == "stopped" {
			if id, ok := d["runId"].(string); ok {
				d["resolved"] = true
				stops[id] = d
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	// Old stop cards must never offer actions for a later run or a different step.
	rows, err := s.query(`SELECT r.id,r.started,r.attempt,r.engine,coalesce(s.name,'未知'),r.summary,r.state
 FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN spaces s ON s.id=r.space_id
 WHERE r.id IN (SELECT value FROM json_each(?)) AND r.kind='dev' AND r.cancel=0
 AND (r.state='running' OR (t.state IN ('developing','parked') AND t.parked_reason!=''
 AND r.id=(SELECT id FROM runs WHERE task_id=t.id ORDER BY created DESC,rowid DESC LIMIT 1)))`, encodeJSON(ids))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, engine, space, summary, state string
		var started int64
		var attempt int
		if err := rows.Scan(&id, &started, &attempt, &engine, &space, &summary, &state); err != nil {
			return err
		}
		if state != "running" {
			if d := stops[id]; d != nil {
				d["resolved"] = false
			}
			continue
		}
		if m := starts[id]; m != nil {
			m.Kind = "result"
			delete(m.Body, "level")
			delete(m.Body, "statusSummary")
			m.Body["phase"] = "progress"
			m.Body["outcome"] = "info"
			m.Body["headline"] = summary
			m.Body["development"] = map[string]any{"state": "running", "runtime": engine + " @ " + space, "attempt": attempt, "startedAt": started}
		}
	}
	return rows.Err()
}
