package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"cadora/internal/model"
)

// PM patrol (T-154). A pass looks for five kinds of trouble and records each
// one as a structured anomaly with a stable fingerprint. It only reads the scheduler's tables and only
// writes patrol_runs / patrol_anomalies: it takes no slot, starts or stops nothing and never touches the
// queue order. Self-healing and reporting build on the records (and dedupe on the fingerprint).
const (
	PatrolEvery = 5 * time.Minute  // a full pass at least this often while the scheduler ticks
	StallAfter  = 30 * time.Minute // an active task with no progress for this long is stalled
	RetryLimit  = 3                // more retries than this of one step is an anomaly
	// PatrolGrace keeps the moment between one run ending and the next starting from counting as an
	// idle queue, and a run that started right as the space said hello from counting as a slot mismatch.
	PatrolGrace = 2 * time.Minute
)

const (
	AnomalyTaskFailed    = "task_failed"
	AnomalyRetryExceeded = "retry_exceeded"
	AnomalyIdleQueue     = "idle_queue"
	AnomalySlotMismatch  = "slot_mismatch"
	AnomalyStalled       = "stalled"
)

// anomaly is one finding of a pass, before it is stored.
type anomaly struct {
	kind, scope        string // scope: task:<id>, project:<id> or space:<id>; with kind it makes the fingerprint
	project, task, run string
	space, detail      string
	tasks              []string
}

// AnomalyFingerprint is stable for the same problem (kind + what it is about) and differs between
// problems. It never contains times or counts, so a problem that persists keeps its fingerprint.
func AnomalyFingerprint(kind, scope string) string {
	sum := sha256.Sum256([]byte(kind + "\x00" + scope))
	return "pa_" + hex.EncodeToString(sum[:8])
}

func (a anomaly) fingerprint() string { return AnomalyFingerprint(a.kind, a.scope) }

// PatrolResult says what one pass did.
type PatrolResult struct {
	Trigger  string          `json:"trigger"`
	At       int64           `json:"at"`
	Found    []model.Anomaly `json:"found"`    // everything seen in this pass (new and continuing)
	New      []string        `json:"new"`      // fingerprints first seen in this pass
	Resolved []string        `json:"resolved"` // fingerprints no longer seen
}

// Patrol runs one full pass now. trigger is "interval" for the 5-minute pass or "event:<kinds>" for a
// self-check started by an event.
func (s *Store) Patrol(trigger string) (*PatrolResult, error) {
	var res *PatrolResult
	err := s.writeNamed("pm_patrol", nil, func(tx *sql.Tx) error {
		var err error
		res, err = patrolTx(tx, s.now(), trigger)
		return err
	})
	return res, err
}

// PatrolTick is called on every scheduler tick (Sweep). It runs the 5-minute pass when it is due, and
// otherwise a self-check as soon as any watched condition appears that is not already on record.
func (s *Store) PatrolTick() (*PatrolResult, error) {
	var res *PatrolResult
	err := s.writeNamed("pm_patrol.tick", nil, func(tx *sql.Tx) error {
		now := s.now()
		var last sql.NullInt64
		if err := tx.QueryRow("SELECT MAX(at) FROM patrol_runs").Scan(&last); err != nil {
			return err
		}
		if !last.Valid || now-last.Int64 >= PatrolEvery.Milliseconds() {
			var err error
			res, err = patrolTx(tx, now, "interval")
			return err
		}
		trigger, err := newEventTrigger(tx, now)
		if err != nil || trigger == "" {
			return err
		}
		res, err = patrolTx(tx, now, trigger)
		return err
	})
	return res, err
}

// SelfCheck runs a pass right after an event (a run finished, failed or was lost) when it brought up a
// condition not yet on record. It returns nil when there was nothing new.
func (s *Store) SelfCheck() (*PatrolResult, error) {
	var res *PatrolResult
	err := s.writeNamed("pm_patrol.self_check", nil, func(tx *sql.Tx) error {
		now := s.now()
		trigger, err := newEventTrigger(tx, now)
		if err != nil || trigger == "" {
			return err
		}
		res, err = patrolTx(tx, now, trigger)
		return err
	})
	return res, err
}

// newEventTrigger returns "event:<kinds>" for the conditions present now that have no open record.
func newEventTrigger(tx *sql.Tx, now int64) (string, error) {
	found, err := detectAnomalies(tx, now)
	if err != nil {
		return "", err
	}
	kinds := map[string]bool{}
	for _, a := range found {
		var one int
		err := tx.QueryRow("SELECT 1 FROM patrol_anomalies WHERE fingerprint=? AND resolved_at=0", a.fingerprint()).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			kinds[a.kind] = true
		} else if err != nil {
			return "", err
		}
	}
	if len(kinds) == 0 {
		return "", nil
	}
	list := make([]string, 0, len(kinds))
	for k := range kinds {
		list = append(list, k)
	}
	sort.Strings(list)
	return "event:" + strings.Join(list, ","), nil
}

func patrolTx(tx *sql.Tx, now int64, trigger string) (*PatrolResult, error) {
	found, err := detectAnomalies(tx, now)
	if err != nil {
		return nil, err
	}
	res := &PatrolResult{Trigger: trigger, At: now, Found: []model.Anomaly{}, New: []string{}, Resolved: []string{}}
	seen := map[string]bool{}
	for _, a := range found {
		fp := a.fingerprint()
		if seen[fp] {
			continue
		}
		seen[fp] = true
		r, err := tx.Exec(`UPDATE patrol_anomalies SET last_seen=?, tasks=?, detail=? WHERE fingerprint=? AND resolved_at=0`,
			now, encodeJSON(a.tasks), a.detail, fp)
		if err != nil {
			return nil, err
		}
		if n, _ := r.RowsAffected(); n == 0 {
			if _, err := tx.Exec(`INSERT INTO patrol_anomalies(fingerprint,kind,project_id,task_id,tasks,run_id,space_id,first_seen,last_seen,trigger,detail)
				VALUES(?,?,?,?,?,?,?,?,?,?,?)`, fp, a.kind, a.project, a.task, encodeJSON(a.tasks), a.run, a.space, now, now, trigger, a.detail); err != nil {
				return nil, err
			}
			res.New = append(res.New, fp)
		}
	}
	// Whatever this pass no longer sees has cleared up.
	rows, err := tx.Query("SELECT fingerprint FROM patrol_anomalies WHERE resolved_at=0")
	if err != nil {
		return nil, err
	}
	var gone []string
	for rows.Next() {
		var fp string
		if err := rows.Scan(&fp); err != nil {
			rows.Close()
			return nil, err
		}
		if !seen[fp] {
			gone = append(gone, fp)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, fp := range gone {
		if _, err := tx.Exec("UPDATE patrol_anomalies SET resolved_at=? WHERE fingerprint=? AND resolved_at=0", now, fp); err != nil {
			return nil, err
		}
	}
	res.Resolved = append(res.Resolved, gone...)
	if _, err := tx.Exec("INSERT INTO patrol_runs(at,trigger,found) VALUES(?,?,?)", now, trigger, len(seen)); err != nil {
		return nil, err
	}
	for fp := range seen {
		a, err := scanAnomaly(tx.QueryRow(anomalySelect+" WHERE fingerprint=? AND resolved_at=0", fp))
		if err != nil {
			return nil, err
		}
		res.Found = append(res.Found, a)
	}
	sort.Slice(res.Found, func(i, j int) bool {
		if res.Found[i].Kind != res.Found[j].Kind {
			return res.Found[i].Kind < res.Found[j].Kind
		}
		return res.Found[i].Fingerprint < res.Found[j].Fingerprint
	})
	return res, nil
}

// detectAnomalies only reads. Each detector is one query over the scheduler's own records.
func detectAnomalies(tx *sql.Tx, now int64) ([]anomaly, error) {
	var out []anomaly
	for _, d := range []func(*sql.Tx, int64) ([]anomaly, error){detectFailed, detectRetries, detectIdleQueue, detectSlotMismatch, detectStalled} {
		found, err := d(tx, now)
		if err != nil {
			return nil, err
		}
		out = append(out, found...)
	}
	return out, nil
}

const openWorkTask = `t.kind<>'parent' AND t.state NOT IN ('done','canceled')`

// A task failed: it is in the failed state, or the last run of it that finished failed or was lost
// (a retry may already be queued; the failure stays on record until a later run of it succeeds).
func detectFailed(tx *sql.Tx, now int64) ([]anomaly, error) {
	rows, err := tx.Query(`SELECT t.id, t.project_id, t.state, COALESCE(r.id,''), COALESCE(r.kind,''), COALESCE(r.state,''), COALESCE(r.summary,'')
		FROM tasks t LEFT JOIN runs r ON r.id=(SELECT f.id FROM runs f WHERE f.task_id=t.id AND f.state IN ('succeeded','failed','lost') AND coalesce(json_extract(nullif(f.result,''),'$.timedOut'),0)=0 ORDER BY f.ended DESC, f.rowid DESC LIMIT 1)
		WHERE t.kind<>'parent' AND t.state<>'canceled' AND t.state<>'done'
		AND (t.state='failed' OR r.state IN ('failed','lost'))
		ORDER BY t.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []anomaly
	for rows.Next() {
		var task, project, state, run, kind, rstate, summary string
		if err := rows.Scan(&task, &project, &state, &run, &kind, &rstate, &summary); err != nil {
			return nil, err
		}
		detail := fmt.Sprintf("%s 的 %s 运行 %s %s", task, kindName(kind), run, map[string]string{"failed": "失败", "lost": "失联"}[rstate])
		if run == "" || (rstate != "failed" && rstate != "lost") {
			detail = task + " 处于失败状态"
		}
		if summary != "" {
			detail += "：" + summary
		}
		out = append(out, anomaly{kind: AnomalyTaskFailed, scope: "task:" + task, project: project, task: task, tasks: []string{task}, run: run, detail: detail})
	}
	return out, rows.Err()
}

// One step of a task was run more than RetryLimit+1 times (the first try plus more than RetryLimit retries).
func detectRetries(tx *sql.Tx, now int64) ([]anomaly, error) {
	rows, err := tx.Query(`SELECT t.id, t.project_id, r.kind, COUNT(*) AS n,
			(SELECT l.id FROM runs l WHERE l.task_id=t.id AND l.kind=r.kind ORDER BY l.rowid DESC LIMIT 1)
		FROM tasks t JOIN runs r ON r.task_id=t.id
		WHERE `+openWorkTask+` AND r.state NOT IN ('canceled','transient')
		GROUP BY t.id, r.kind HAVING n > ?
		ORDER BY t.id, n DESC, r.kind`, RetryLimit+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []anomaly
	done := map[string]bool{}
	for rows.Next() {
		var task, project, kind, last string
		var n int
		if err := rows.Scan(&task, &project, &kind, &n, &last); err != nil {
			return nil, err
		}
		if done[task] {
			continue // one record per task, for its most retried step
		}
		done[task] = true
		out = append(out, anomaly{kind: AnomalyRetryExceeded, scope: "task:" + task, project: project, task: task, tasks: []string{task}, run: last,
			detail: fmt.Sprintf("%s 的%s已经跑了 %d 次（重试 %d 次，超过 %d 次）", task, kindName(kind), n, n-1, RetryLimit)})
	}
	return out, rows.Err()
}

// Nothing of a project is running while runs of it wait in the queue, past the grace period.
func detectIdleQueue(tx *sql.Tx, now int64) ([]anomaly, error) {
	grace := now - PatrolGrace.Milliseconds()
	rows, err := tx.Query(`SELECT t.project_id, r.id, t.id FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE r.state='queued' AND r.cancel=0 AND coalesce(json_extract(nullif(r.result,''),'$.retryAt'),0)<=? AND (`+runnableTaskState+`)
		AND NOT EXISTS (SELECT 1 FROM runs a JOIN tasks at ON at.id=a.task_id WHERE at.project_id=t.project_id AND a.state='running')
		ORDER BY t.project_id, `+dispatchOrder, now)
	if err != nil {
		return nil, err
	}
	type proj struct {
		run      string
		tasks    []string
		seenTask map[string]bool
	}
	byProject := map[string]*proj{}
	var order []string
	for rows.Next() {
		var project, run, task string
		if err := rows.Scan(&project, &run, &task); err != nil {
			rows.Close()
			return nil, err
		}
		p := byProject[project]
		if p == nil {
			p = &proj{run: run, seenTask: map[string]bool{}}
			byProject[project] = p
			order = append(order, project)
		}
		if !p.seenTask[task] {
			p.seenTask[task] = true
			p.tasks = append(p.tasks, task)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []anomaly
	for _, project := range order {
		// Something of it started or ended a moment ago, or everything queued is brand new: the
		// scheduler is between two runs, not stuck.
		var recent int
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND
			(r.ended>? OR r.started>?))`, project, grace, grace).Scan(&recent); err != nil {
			return nil, err
		}
		var oldest sql.NullInt64
		if err := tx.QueryRow(`SELECT MIN(r.created) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.state='queued' AND r.cancel=0`, project).Scan(&oldest); err != nil {
			return nil, err
		}
		if recent == 1 || !oldest.Valid || oldest.Int64 > grace {
			continue
		}
		p := byProject[project]
		out = append(out, anomaly{kind: AnomalyIdleQueue, scope: "project:" + project, project: project, task: p.tasks[0], tasks: p.tasks, run: p.run,
			detail: fmt.Sprintf("%s 没有任务在跑，队列里还有 %d 个任务在等：%s", project, len(p.tasks), strings.Join(p.tasks, "、"))})
	}
	return out, nil
}

// A space's slots are taken by runs it does not say it is running (or it runs more than it has slots).
// "Actually running" is the list the space sent with its last hello; without a recent one we do not guess.
func detectSlotMismatch(tx *sql.Tx, now int64) ([]anomaly, error) {
	rows, err := tx.Query(`SELECT s.id, s.slots, COALESCE(sr.running,''), COALESCE(sr.at,0) FROM spaces s LEFT JOIN space_reports sr ON sr.space_id=s.id
		WHERE s.state='online' ORDER BY s.id`)
	if err != nil {
		return nil, err
	}
	type space struct {
		id, running string
		slots       int
		at          int64
	}
	var spaces []space
	for rows.Next() {
		var sp space
		if err := rows.Scan(&sp.id, &sp.slots, &sp.running, &sp.at); err != nil {
			rows.Close()
			return nil, err
		}
		spaces = append(spaces, sp)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []anomaly
	for _, sp := range spaces {
		type occ struct {
			run, task, project string
			started            int64
		}
		rr, err := tx.Query(`SELECT r.id, r.task_id, t.project_id, r.started FROM runs r JOIN tasks t ON t.id=r.task_id
			WHERE r.space_id=? AND r.state='running' ORDER BY r.started, r.id`, sp.id)
		if err != nil {
			return nil, err
		}
		var occupied []occ
		for rr.Next() {
			var o occ
			if err := rr.Scan(&o.run, &o.task, &o.project, &o.started); err != nil {
				rr.Close()
				return nil, err
			}
			occupied = append(occupied, o)
		}
		rr.Close()
		if err := rr.Err(); err != nil {
			return nil, err
		}
		fresh := sp.at > 0 && now-sp.at <= SpaceOfflineAfter.Milliseconds()
		var reported []string
		decodeJSON(sp.running, &reported)
		inReport := map[string]bool{}
		for _, id := range reported {
			inReport[id] = true
		}
		var ghosts []occ
		if fresh {
			for _, o := range occupied {
				// Started well before the space last said what it runs, and not in that list.
				if !inReport[o.run] && o.started < sp.at-PatrolGrace.Milliseconds()/4 {
					ghosts = append(ghosts, o)
				}
			}
		}
		var unknown []string
		if fresh {
			for _, id := range reported {
				var state string
				var ended int64
				err := tx.QueryRow("SELECT state, ended FROM runs WHERE id=? AND space_id=?", id, sp.id).Scan(&state, &ended)
				if errors.Is(err, sql.ErrNoRows) || (err == nil && state != "running" && ended < sp.at) {
					unknown = append(unknown, id)
				} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
					return nil, err
				}
			}
		}
		over := len(occupied) > sp.slots
		if len(ghosts) == 0 && len(unknown) == 0 && !over {
			continue
		}
		a := anomaly{kind: AnomalySlotMismatch, scope: "space:" + sp.id, space: sp.id, tasks: []string{}}
		var parts []string
		if fresh {
			parts = append(parts, fmt.Sprintf("%s 记着占用 %d 个槽位（共 %d 个），空间上一次报告实际在跑 %d 个", sp.id, len(occupied), sp.slots, len(reported)))
		} else {
			parts = append(parts, fmt.Sprintf("%s 记着占用 %d 个槽位，超过了它的 %d 个槽位", sp.id, len(occupied), sp.slots))
		}
		addTask := func(o occ) {
			for _, t := range a.tasks {
				if t == o.task {
					return
				}
			}
			a.tasks = append(a.tasks, o.task)
			if a.task == "" {
				a.task, a.project, a.run = o.task, o.project, o.run
			}
		}
		if len(ghosts) > 0 {
			var ids []string
			for _, g := range ghosts {
				addTask(g)
				ids = append(ids, g.run+"（"+g.task+"）")
			}
			parts = append(parts, "占着槽位但空间没在跑："+strings.Join(ids, "、"))
		}
		if len(unknown) > 0 {
			parts = append(parts, "空间在跑但没有占槽位："+strings.Join(unknown, "、"))
		}
		if over {
			for _, o := range occupied {
				addTask(o)
			}
		}
		a.detail = strings.Join(parts, "；")
		out = append(out, a)
	}
	return out, nil
}

// An active task has shown no progress (state change, run start or end, activity or log line) for StallAfter.
func detectStalled(tx *sql.Tx, now int64) ([]anomaly, error) {
	rows, err := tx.Query(`SELECT t.id, t.project_id, t.state,
			MAX(t.updated,
				COALESCE((SELECT MAX(MAX(r.created, r.started, r.ended)) FROM runs r WHERE r.task_id=t.id),0),
				COALESCE((SELECT MAX(p.at) FROM run_progress p JOIN runs r ON r.id=p.run_id WHERE r.task_id=t.id),0)) AS progress,
			COALESCE((SELECT r.id FROM runs r WHERE r.task_id=t.id ORDER BY r.rowid DESC LIMIT 1),'')
		FROM tasks t
		WHERE t.kind<>'parent' AND t.state IN ('developing','designing','verifying','integrating','investigating')
		ORDER BY t.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []anomaly
	for rows.Next() {
		var task, project, state, run string
		var progress int64
		if err := rows.Scan(&task, &project, &state, &progress, &run); err != nil {
			return nil, err
		}
		if now-progress < StallAfter.Milliseconds() {
			continue
		}
		out = append(out, anomaly{kind: AnomalyStalled, scope: "task:" + task, project: project, task: task, tasks: []string{task}, run: run,
			detail: fmt.Sprintf("%s 在%s已经 %d 分钟没有进展，最后一次进展在 %s", task, stateName(state), (now-progress)/60_000, atBeijing(progress, "01-02 15:04"))})
	}
	return out, rows.Err()
}

func kindName(kind string) string {
	if n, ok := map[string]string{"dev": "开发", "design": "设计", "knowledge": "知识写入", "verify": "验收", "integrate": "合并",
		"resolve": "冲突处理", "sync": "同步", "investigate": "排查"}[kind]; ok {
		return n
	}
	return "运行"
}

func stateName(state string) string {
	if n, ok := map[string]string{"developing": "开发中", "designing": "设计中", "verifying": "验收中", "integrating": "合并中", "investigating": "排查中"}[state]; ok {
		return n
	}
	return state
}

const anomalySelect = `SELECT fingerprint,kind,project_id,task_id,tasks,run_id,space_id,first_seen,last_seen,resolved_at,trigger,detail FROM patrol_anomalies`

type rowScanner interface{ Scan(dest ...any) error }

func scanAnomaly(r rowScanner) (model.Anomaly, error) {
	var a model.Anomaly
	var tasks string
	err := r.Scan(&a.Fingerprint, &a.Kind, &a.ProjectID, &a.TaskID, &tasks, &a.RunID, &a.SpaceID, &a.FirstSeen, &a.LastSeen, &a.ResolvedAt, &a.Trigger, &a.Detail)
	a.Tasks = []string{}
	decodeJSON(tasks, &a.Tasks)
	return a, err
}

func queryAnomalies(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, where string, args ...any) ([]model.Anomaly, error) {
	rows, err := q.Query(anomalySelect+" WHERE "+where+" ORDER BY first_seen, id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Anomaly{}
	for rows.Next() {
		a, err := scanAnomaly(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// Anomalies lists a project's patrol records, oldest first. A space anomaly belongs to every project
// assigned to that space. openOnly leaves out the ones that cleared up.
func (s *Store) Anomalies(projectID string, openOnly bool) ([]model.Anomaly, error) {
	where := `(project_id=? OR (space_id<>'' AND space_id IN (SELECT space_id FROM space_assignments WHERE project_id=?)))`
	if openOnly {
		where += " AND resolved_at=0"
	}
	list, err := queryAnomalies(s.db, where, projectID, projectID)
	if err != nil {
		return nil, err
	}
	return s.scopeAnomalies(projectID, list)
}

// TaskAnomalies lists the patrol records that involve a task, oldest first.
func (s *Store) TaskAnomalies(taskID string) ([]model.Anomaly, error) {
	list, err := queryAnomalies(s.db, `task_id=? OR EXISTS (SELECT 1 FROM json_each(patrol_anomalies.tasks) WHERE value=?)`, taskID, taskID)
	if err != nil {
		return nil, err
	}
	return s.scopeAnomalies(s.ConversationProject("task:"+taskID), list)
}

// LastPatrol is when the last pass ran and what started it (zero when none ran yet).
func (s *Store) LastPatrol() (at int64, trigger string, err error) {
	err = s.db.QueryRow("SELECT at, trigger FROM patrol_runs ORDER BY at DESC, id DESC LIMIT 1").Scan(&at, &trigger)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "", nil
	}
	return at, trigger, err
}
