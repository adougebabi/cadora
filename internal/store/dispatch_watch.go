package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"cadora/internal/brand"
)

// Dispatch watch (T-171).
//
// Diagnosis and self-healing never go through the queue: a queued investigation needs dispatch to run,
// and dispatch is exactly what is broken when they are needed. DiagnoseDispatch only reads, HealDispatch
// releases slots held by runs the space does not run and re-queues ready tasks that lost their run; both
// run right here in the control plane, take no slot and never touch the queue order.
//
// WatchDispatch runs on every scheduler tick. When a project has work that should be running but nothing
// is dispatched — /space/v1/next keeps failing with 5xx, or a startable run has waited more than
// DispatchStallAfter with no new run started — PM says in the group, in one first-person sentence, that
// dispatch stopped, why, how many queued runs it holds up, and which command to run on which machine.
// One report per cause (dispatch_stalls); when dispatch recovers the record goes, so a new stall is
// reported again.

// DispatchStallAfter, NextFailStreak and NextEndpoint are shared with the read-only diagnosis (diagnose.go).
const (
	// WorkerPollStale: an online space with a free slot that has not asked /next for work for this long
	// has a worker that stopped polling.
	WorkerPollStale = 3 * time.Minute
)

// Stall causes.
const (
	StallNext5xx       = "next_5xx"       // /space/v1/next keeps answering 5xx
	StallNoSpace       = "no_space"       // no space assigned that may run the work
	StallSpaceOffline  = "space_offline"  // the spaces that could run it are offline
	StallWorkerIdle    = "worker_idle"    // a space is online with free slots but stopped asking for work
	StallGhostSlots    = "ghost_slots"    // slots held by runs the space does not run
	StallSchedulerIdle = "scheduler_idle" // everything looks fine yet nothing is dispatched
)

// ---------- /next health ----------

// NextFailure is the current run of failed /next answers (no success since First).
type NextFailure struct {
	Status int    `json:"status"`
	Error  string `json:"error"`
	Count  int    `json:"count"`
	First  int64  `json:"first"`
	Last   int64  `json:"last"`
	Space  string `json:"space"`
	// Stage is the dispatch step whose read failed (DISPATCH_READ answers, T-674).
	Stage string `json:"stage,omitempty"`
}

type nextHealth struct {
	mu    sync.Mutex
	since int64            // when this process started watching (first note or diagnosis)
	polls map[string]int64 // space -> last time it asked /next
	fail  *NextFailure
	// lastFail is the last 5xx answer, kept after it recovers: waits are counted from it, so the
	// moment /next works again is not reported as a 10-minute stall.
	lastFail int64
}

func (h *nextHealth) start(now int64) {
	if h.since == 0 {
		h.since = now
	}
	if h.polls == nil {
		h.polls = map[string]int64{}
	}
}

// noteNext records one /next answer. A store.Error carries its status; anything else is answered 500.
func (s *Store) noteNext(spaceID string, err error) {
	now := s.now()
	h := &s.next
	h.mu.Lock()
	defer h.mu.Unlock()
	h.start(now)
	h.polls[spaceID] = now
	status := 0
	stage := ""
	if err != nil {
		status = 500
		var se *Error
		if errors.As(err, &se) {
			status, stage = se.Status, se.Stage
		}
	}
	if status < 500 {
		// 2xx/204, or a 4xx about this one space (removed, unauthorised): the endpoint itself works.
		if status == 0 {
			h.fail = nil
		}
		return
	}
	if h.fail == nil || h.fail.Status != status {
		h.fail = &NextFailure{Status: status, First: now}
	}
	h.fail.Count++
	h.fail.Last = now
	h.lastFail = now
	h.fail.Error = truncate(strings.TrimSpace(err.Error()), 300)
	h.fail.Space = spaceID
	h.fail.Stage = stage
}

func (s *Store) nextSnapshot(now int64) (since, lastFail int64, polls map[string]int64, fail *NextFailure) {
	h := &s.next
	h.mu.Lock()
	defer h.mu.Unlock()
	h.start(now)
	polls = make(map[string]int64, len(h.polls))
	for k, v := range h.polls {
		polls[k] = v
	}
	if h.fail != nil {
		f := *h.fail
		fail = &f
	}
	return h.since, h.lastFail, polls, fail
}

// ---------- where to run what ----------

// controlPlaneHint says where the control plane runs, for the command in a stall report. A variable so
// tests can pin it.
var controlPlaneHint = func() cpHint {
	host, _ := os.Hostname()
	_, err := os.Stat("/.dockerenv")
	return cpHint{Host: host, Docker: err == nil, Root: os.Getuid() == 0}
}

type cpHint struct {
	Host         string
	Docker, Root bool
}

func (h cpHint) machine() string {
	if h.Docker {
		return "控制面那台机器（docker compose 所在目录）"
	}
	if h.Host != "" {
		return "控制面那台机器 " + h.Host
	}
	return "控制面那台机器"
}

func (h cpHint) systemctl() string {
	if h.Root {
		return "systemctl"
	}
	return "systemctl --user"
}

func (h cpHint) logs() string {
	if h.Docker {
		return "docker compose logs --tail 200 " + brand.Binary
	}
	if h.Root {
		return "journalctl -u " + brand.Binary + "-server -n 200"
	}
	return "journalctl --user -u " + brand.Binary + "-server -n 200"
}

func (h cpHint) restart() string {
	if h.Docker {
		return "docker compose restart " + brand.Binary
	}
	return h.systemctl() + " restart " + brand.Binary + "-server"
}

func (h cpHint) cli(dataDir string, args ...string) string {
	if h.Docker {
		return "docker compose exec " + brand.Binary + " " + brand.Binary + " " + strings.Join(args, " ")
	}
	cmd := brand.Binary + " " + strings.Join(args, " ")
	if dataDir != "" {
		cmd += " --data " + dataDir
	}
	return cmd
}

// restartSpace is the command that restarts a space's program on its own machine.
func restartSpace(osName string) string {
	switch osName {
	case "darwin":
		return "launchctl kickstart -k gui/$(id -u)/com." + brand.Binary + ".space"
	case "linux":
		return "systemctl --user restart " + brand.Binary + "-space"
	}
	return brand.Binary + " space run"
}

// schemaError: the error comes from a database missing a table or column (a skipped migration).
func schemaError(msg string) bool {
	m := strings.ToLower(msg)
	return strings.Contains(m, "no such column") || strings.Contains(m, "no such table") || strings.Contains(m, "has no column")
}

// ---------- diagnosis ----------

// DispatchSpace is one space of the project as dispatch sees it.
type DispatchSpace struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	State    string `json:"state"`
	OS       string `json:"os,omitempty"`
	Slots    int    `json:"slots"`
	Running  int    `json:"running"`
	LastSeen int64  `json:"lastSeen"`
	// LastPoll is when it last asked /next for work (0: not since the control plane started).
	LastPoll int64 `json:"lastPoll"`
}

// GhostSlot is a slot held by a run the space does not say it runs.
type GhostSlot struct {
	Run   string `json:"run"`
	Task  string `json:"task"`
	Space string `json:"space"`
	// Other: another project's run holds the slot; Run and Task are left out (T-801).
	Other bool `json:"other,omitempty"`

	project string
}

// DispatchDiagnosis is what PM found out about dispatch for one project, without changing anything.
type DispatchDiagnosis struct {
	ProjectID string `json:"projectId"`
	At        int64  `json:"at"`
	Stalled   bool   `json:"stalled"`
	// Cause is the stall's kind (Stall*), Key the cause plus what it is about: a report is sent once per key.
	Cause   string `json:"cause,omitempty"`
	Key     string `json:"key,omitempty"`
	Reason  string `json:"reason,omitempty"`  // X: why dispatch stopped
	Machine string `json:"machine,omitempty"` // where Y runs
	Command string `json:"command,omitempty"` // Y
	// Affected is how many queued runs the stall holds up; Tasks their tasks in queue order.
	Affected int      `json:"affected"`
	Tasks    []string `json:"tasks"`
	// Queued is every queued run of the project; Waiting how many of them wait for a known reason
	// (dependency, budget, engine quota, the person, full slots) that is not a dispatch problem.
	Queued  int `json:"queued"`
	Waiting int `json:"waiting"`
	// OldestWait is when the longest-waiting startable run was queued; LastStart when a run of the project
	// last started (0: none).
	OldestWait int64           `json:"oldestWait,omitempty"`
	LastStart  int64           `json:"lastStart,omitempty"`
	Spaces     []DispatchSpace `json:"spaces"`
	Next       *NextFailure    `json:"next,omitempty"`
	Ghosts     []GhostSlot     `json:"ghosts,omitempty"`
	Evidence   []string        `json:"evidence"`
	// Unclaimed: queued agent runs (dev, design, plan, investigate) that could start but no space has taken,
	// with each space's latest reason for passing them over. WaitHours: why queued runs waited over the last day, in hours by kind.
	Unclaimed []UnclaimedRun `json:"unclaimed,omitempty"`
	WaitHours []string       `json:"waitHours24h,omitempty"`
}

// DiagnoseDispatch looks at dispatch for a project right now. Read only; it runs directly, not queued.
func (s *Store) DiagnoseDispatch(projectID string) (*DispatchDiagnosis, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	d, err := s.diagnoseTx(tx, projectID, s.now())
	if err != nil {
		return nil, err
	}
	tx.Rollback()
	d.Unclaimed = s.unclaimedNow(projectID)
	if h, err := s.DispatchWaitHours(projectID, 24); err == nil {
		d.WaitHours = sortedWaitHours(h)
	}
	return d, nil
}

type queuedItem struct {
	run, task string
	created   int64
}

func (s *Store) diagnoseTx(tx *sql.Tx, projectID string, now int64) (*DispatchDiagnosis, error) {
	d := &DispatchDiagnosis{ProjectID: projectID, At: now, Tasks: []string{}, Spaces: []DispatchSpace{}, Evidence: []string{}}
	since, lastFail, polls, fail := s.nextSnapshot(now)

	// Queued runs that are waiting to be dispatched (the same rows NextRun looks at).
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.created FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0 AND (`+runnableTaskState+`)
		AND NOT EXISTS (SELECT 1 FROM runs a WHERE a.task_id=r.task_id AND a.state='running')
		ORDER BY `+dispatchOrder, projectID)
	if err != nil {
		return nil, err
	}
	var queued []queuedItem
	for rows.Next() {
		var q queuedItem
		if err := rows.Scan(&q.run, &q.task, &q.created); err != nil {
			rows.Close()
			return nil, err
		}
		queued = append(queued, q)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	d.Queued = len(queued)

	var lastStart sql.NullInt64
	if err := tx.QueryRow(`SELECT MAX(r.started) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.started>0`, projectID).Scan(&lastStart); err != nil {
		return nil, err
	}
	d.LastStart = lastStart.Int64

	// The project's spaces.
	rows, err = tx.Query(`SELECT s.id, s.name, s.state, s.slots, s.last_seen, COALESCE(s.detected,'{}'),
			`+liveRunsOnSpace("s.id")+`
		FROM spaces s JOIN space_assignments a ON a.space_id=s.id WHERE a.project_id=? ORDER BY s.name, s.id`, projectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var sp DispatchSpace
		var det string
		if err := rows.Scan(&sp.ID, &sp.Name, &sp.State, &sp.Slots, &sp.LastSeen, &det, &sp.Running); err != nil {
			rows.Close()
			return nil, err
		}
		var dd Detected
		decodeJSON(det, &dd)
		sp.OS = dd.OS
		sp.LastPoll = polls[sp.ID]
		d.Spaces = append(d.Spaces, sp)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, sp := range d.Spaces {
		if sp.State != "online" {
			continue
		}
		g, err := ghostRuns(tx, sp.ID, now)
		if err != nil {
			return nil, err
		}
		for i := range g {
			if g[i].project != projectID {
				g[i] = GhostSlot{Space: g[i].Space, Other: true}
			}
		}
		d.Ghosts = append(d.Ghosts, g...)
	}

	d.Evidence = append(d.Evidence, fmt.Sprintf("排队中的运行 %d 个", len(queued)))
	for _, sp := range d.Spaces {
		poll := "控制面启动以来没来领过任务"
		if sp.LastPoll > 0 {
			poll = ago(now, sp.LastPoll) + "来领过任务"
		}
		d.Evidence = append(d.Evidence, fmt.Sprintf("空间 %s：%s，槽位 %d/%d，%s", sp.Name, map[string]string{"online": "在线", "offline": "离线"}[sp.State], sp.Running, sp.Slots, poll))
	}
	if d.LastStart > 0 {
		d.Evidence = append(d.Evidence, "最近一次拉起运行在 "+ago(now, d.LastStart))
	} else {
		d.Evidence = append(d.Evidence, "这个项目还没有拉起过运行")
	}
	if len(queued) == 0 {
		return d, nil
	}
	cp := controlPlaneHint()

	// 1. The dispatch endpoint itself keeps failing: every queued run is held up, report at once.
	if fail != nil && fail.Count >= NextFailStreak {
		d.Next = fail
		d.Stalled, d.Cause, d.Key = true, StallNext5xx, fmt.Sprintf("%s:%d", StallNext5xx, fail.Status)
		d.Affected = len(queued)
		for _, q := range queued {
			d.addTask(q.task)
		}
		d.Reason = fmt.Sprintf("派工接口 %s 连续 %d 次报 %d 错误", NextEndpoint, fail.Count, fail.Status)
		d.Machine = cp.machine()
		if schemaError(fail.Error) {
			backup := cp.cli(s.DataDir, "backup", backupPath(cp, s.DataDir))
			d.Command = backup + " && " + cp.restart()
			d.Evidence = append(d.Evidence, "报错是数据库缺表或缺字段：先备份，再重启控制面，启动校验会在日志里写明缺了什么、该补哪个迁移")
		} else {
			d.Command = cp.logs()
		}
		d.Evidence = append(d.Evidence, fmt.Sprintf("%s 从 %s 起连续 %d 次返回 %d（最近一次 %s，来自空间 %s）：%s",
			NextEndpoint, atBeijing(fail.First, "01-02 15:04:05"), fail.Count, fail.Status, ago(now, fail.Last), fail.Space, fail.Error))
		return d, nil
	}

	// 2. Sort what waits into "waits for a known reason" and "should have been dispatched".
	snap := s.waitReasonsTx(tx, projectID)
	known := len(snap.reasons) > 0
	var startable, offline, unassigned, slotsFull []queuedItem
	seen := map[string]bool{}
	for _, q := range queued {
		if seen[q.task] {
			continue
		}
		seen[q.task] = true
		why := snap.reasons[q.task]
		switch {
		case !known || why == "马上开始":
			startable = append(startable, q)
		case why == "能做这一步的空间都不在线" || strings.HasSuffix(why, "："+dispatchSpaceOffline):
			offline = append(offline, q)
		case why == "项目还没有分配能做这一步的空间":
			unassigned = append(unassigned, q)
		case strings.HasPrefix(why, "槽位已"):
			slotsFull = append(slotsFull, q)
		default:
			d.Waiting++
		}
	}
	if !known {
		d.Evidence = append(d.Evidence, "排队原因算不出来（读调度记录出错），按都该开始处理")
	}
	cutoff := now - DispatchStallAfter.Milliseconds()
	if d.LastStart > cutoff {
		// A run started within the window: dispatch is working (the rest waits its turn).
		return d, nil
	}
	if since > cutoff || lastFail > cutoff {
		// The control plane just started, or /next just came back: give dispatch the full window first.
		return d, nil
	}
	old := func(list []queuedItem) []queuedItem {
		var out []queuedItem
		for _, q := range list {
			if q.created <= cutoff {
				out = append(out, q)
			}
		}
		return out
	}
	stuck := func(cause, key, reason, machine, command string, list []queuedItem) *DispatchDiagnosis {
		d.Stalled, d.Cause, d.Key, d.Reason, d.Machine, d.Command = true, cause, key, reason, machine, command
		d.Affected = len(list)
		d.OldestWait = list[0].created
		for _, q := range list {
			d.addTask(q.task)
			if q.created < d.OldestWait {
				d.OldestWait = q.created
			}
		}
		d.Evidence = append(d.Evidence, fmt.Sprintf("等得最久的从 %s 排到现在没派出去，超过 %d 分钟", atBeijing(d.OldestWait, "01-02 15:04"), int(DispatchStallAfter.Minutes())))
		return d
	}
	// Slots held by runs the space is not running: PM can release them itself.
	if list := old(append(append([]queuedItem{}, startable...), slotsFull...)); len(list) > 0 && len(d.Ghosts) > 0 {
		var ids []string
		for _, g := range d.Ghosts {
			if g.Other {
				ids = append(ids, "其他项目的运行")
				continue
			}
			ids = append(ids, g.Run+"（"+g.Task+"）")
		}
		d.Evidence = append(d.Evidence, "占着槽位但空间没在跑："+strings.Join(ids, "、"))
		return stuck(StallGhostSlots, StallGhostSlots+":"+d.Ghosts[0].Space, fmt.Sprintf("%d 个槽位被空间早就没在跑的运行占着", len(d.Ghosts)),
			cp.machine(), "", list), nil
	}
	if list := old(unassigned); len(list) > 0 {
		var name string
		tx.QueryRow("SELECT name FROM spaces ORDER BY state='online' DESC, name LIMIT 1").Scan(&name)
		if name == "" {
			name = "<空间名>"
		}
		return stuck(StallNoSpace, StallNoSpace, "项目没有分配能跑这一步的空间", cp.machine(), cp.cli(s.DataDir, "project", "assign", projectID, name), list), nil
	}
	if list := old(offline); len(list) > 0 {
		var off []DispatchSpace
		for _, sp := range d.Spaces {
			if sp.State != "online" {
				off = append(off, sp)
			}
		}
		if len(off) > 0 {
			sp := off[0]
			reason := fmt.Sprintf("空间 %s 离线了（最后一次联系在 %s）", sp.Name, ago(now, sp.LastSeen))
			return stuck(StallSpaceOffline, StallSpaceOffline+":"+sp.ID, reason, "空间机器 "+sp.Name, restartSpace(sp.OS), list), nil
		}
	}
	list := old(startable)
	if len(list) == 0 {
		return d, nil
	}
	// Online with a free slot, yet it stopped asking for work.
	stale := now - WorkerPollStale.Milliseconds()
	if since <= stale {
		for _, sp := range d.Spaces {
			if sp.State == "online" && sp.Running < sp.Slots && max(sp.LastPoll, since) <= stale {
				reason := fmt.Sprintf("空间 %s 在线、有空槽位，但 worker 已经 %d 分钟没来领任务", sp.Name, (now-max(sp.LastPoll, since))/60_000)
				return stuck(StallWorkerIdle, StallWorkerIdle+":"+sp.ID, reason, "空间机器 "+sp.Name, restartSpace(sp.OS), list), nil
			}
		}
	}
	return stuck(StallSchedulerIdle, StallSchedulerIdle, "调度循环没在派工：有空槽位、空间在领任务，但排着的运行一直没派出去",
		cp.machine(), cp.restart(), list), nil
}

func (d *DispatchDiagnosis) addTask(id string) {
	if !slices.Contains(d.Tasks, id) {
		d.Tasks = append(d.Tasks, id)
	}
}

func backupPath(cp cpHint, dataDir string) string {
	if cp.Docker {
		return "/data/backup.db"
	}
	if dataDir == "" {
		return "backup.db"
	}
	return filepath.Join(dataDir, "backup.db")
}

func ago(now, at int64) string {
	if at <= 0 {
		return "未知"
	}
	d := time.Duration(now-at) * time.Millisecond
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%d 秒前", int(d.Seconds()))
	case d < time.Hour:
		return fmt.Sprintf("%d 分钟前", int(d.Minutes()))
	}
	return atBeijing(at, "01-02 15:04")
}

// ghostRuns: runs holding a slot of the space that its last report (fresh) does not list, and that started
// well before that report. Without a fresh report nothing is guessed.
func ghostRuns(tx *sql.Tx, spaceID string, now int64) ([]GhostSlot, error) {
	var running string
	var at int64
	err := tx.QueryRow("SELECT running, at FROM space_reports WHERE space_id=?", spaceID).Scan(&running, &at)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if at <= 0 || now-at > SpaceOfflineAfter.Milliseconds() {
		return nil, nil
	}
	var reported []string
	decodeJSON(running, &reported)
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.started, COALESCE(t.project_id,'') FROM runs r LEFT JOIN tasks t ON t.id=r.task_id
		WHERE r.space_id=? AND r.state='running' ORDER BY r.started, r.id`, spaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []GhostSlot
	for rows.Next() {
		var g GhostSlot
		var started int64
		if err := rows.Scan(&g.Run, &g.Task, &started, &g.project); err != nil {
			return nil, err
		}
		if !slices.Contains(reported, g.Run) && started < at-PatrolGrace.Milliseconds()/4 {
			g.Space = spaceID
			out = append(out, g)
		}
	}
	return out, rows.Err()
}

// ---------- self-healing ----------

// HealResult is what HealDispatch did.
type HealResult struct {
	Released []GhostSlot `json:"released"`
	// ReleasedOther counts slots other projects' runs held on the shared spaces: released too (they block
	// this project), told in the project they belong to and only counted here (T-801).
	ReleasedOther int      `json:"releasedOther,omitempty"`
	Requeued      []string `json:"requeued"` // ready tasks that had no run and got one
	Text          string   `json:"text"`     // one first-person sentence about it ("" when nothing was done)
}

// HealDispatch releases the project's slots held by runs their space does not run (each run goes back
// into the queue) and queues a run for ready tasks that have none. It runs directly, takes no slot and
// does not change the queue order; when it did something, PM says so in the group.
func (s *Store) HealDispatch(projectID string) (*HealResult, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	var res *HealResult
	err := s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicSpaces}, func(tx *sql.Tx) error {
		var err error
		res, err = s.healTx(tx, projectID, s.now())
		if err != nil || res.Text == "" {
			return err
		}
		return say(tx, s.now(), projectID, "pm", chatLine{Text: res.Text, Detail: res.detail(), TaskID: res.lead()})
	})
	return res, err
}

func (r *HealResult) lead() string {
	if len(r.Released) > 0 {
		return r.Released[0].Task
	}
	if len(r.Requeued) > 0 {
		return r.Requeued[0]
	}
	return ""
}

func (r *HealResult) detail() string {
	var lines []string
	for _, g := range r.Released {
		lines = append(lines, fmt.Sprintf("释放 %s 的运行 %s（空间 %s 的报告里没有它，槽位空占），已重新排队", g.Task, g.Run, g.Space))
	}
	for _, t := range r.Requeued {
		lines = append(lines, t+" 在等开始却没有排着的运行，已补排")
	}
	if r.ReleasedOther > 0 {
		lines = append(lines, fmt.Sprintf("另外释放了其他项目空占的 %d 个槽位", r.ReleasedOther))
	}
	return strings.Join(lines, "\n")
}

func (s *Store) healTx(tx *sql.Tx, projectID string, now int64) (*HealResult, error) {
	res := &HealResult{Released: []GhostSlot{}, Requeued: []string{}}
	rows, err := tx.Query(`SELECT s.id FROM spaces s JOIN space_assignments a ON a.space_id=s.id WHERE a.project_id=? AND s.state='online' ORDER BY s.id`, projectID)
	if err != nil {
		return nil, err
	}
	var spaces []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		spaces = append(spaces, id)
	}
	rows.Close()
	for _, sp := range spaces {
		ghosts, err := ghostRuns(tx, sp, now)
		if err != nil {
			return nil, err
		}
		for _, g := range ghosts {
			var kind, bot string
			var attempt int
			if err := tx.QueryRow("SELECT kind, bot_id, attempt FROM runs WHERE id=? AND state='running'", g.Run).Scan(&kind, &bot, &attempt); err != nil {
				if errors.Is(err, sql.ErrNoRows) {
					continue
				}
				return nil, err
			}
			// Logged before the change (spec cadora/cleanup-safety): which task, which run, why.
			log.Printf("dispatch heal: release slot of run %s (task %s) on space %s: not in the space's last report", g.Run, g.Task, sp)
			if _, err := tx.Exec("UPDATE runs SET state='lost', ended=?, summary='槽位空占：空间没在跑它，已释放', cancel=1 WHERE id=? AND state='running'", now, g.Run); err != nil {
				return nil, err
			}
			tx.Exec("UPDATE bots SET status='idle', activity='' WHERE id=? AND current_task_id=?", bot, g.Task)
			// Not the run's fault: the same attempt goes back into the queue.
			if err := queueRun(tx, now, g.Task, kind, bot, attempt); err != nil {
				return nil, err
			}
			if g.project == projectID {
				res.Released = append(res.Released, g)
				continue
			}
			res.ReleasedOther++
			if g.project != "" {
				own := &HealResult{Released: []GhostSlot{g}}
				own.Text = own.text()
				if err := say(tx, now, g.project, "pm", chatLine{Text: own.Text, Detail: own.detail(), TaskID: g.Task}); err != nil {
					return nil, err
				}
			}
		}
	}
	orphans, err := readyWithoutRun(tx, projectID)
	if err != nil {
		return nil, err
	}
	for _, o := range orphans {
		if err := queueRun(tx, now, o.id, initialRunKind(o.kind), o.bot, 1); err != nil {
			return nil, err
		}
		res.Requeued = append(res.Requeued, o.id)
	}
	res.Text = res.text()
	return res, nil
}

// text is the first-person sentence about what was done, "" when nothing was.
func (res *HealResult) text() string {
	switch {
	case len(res.Released) > 0 && len(res.Requeued) > 0:
		return fmt.Sprintf("我把 %d 个空占的槽位放出来了，%s 重新排上，另外给 %s 补排了运行", len(res.Released), joinTaskIDs(ghostTasks(res.Released)), joinTaskIDs(res.Requeued))
	case len(res.Released) > 0:
		return fmt.Sprintf("我把 %d 个空占的槽位放出来了，%s 重新排上，空间领到就会开始", len(res.Released), joinTaskIDs(ghostTasks(res.Released)))
	case len(res.Requeued) > 0:
		return fmt.Sprintf("%s 在等开始却没有排着的运行，我直接给补排上了", joinTaskIDs(res.Requeued))
	case res.ReleasedOther > 0:
		return fmt.Sprintf("我把其他项目空占的 %d 个槽位放出来了，空间有空位就会接着派工", res.ReleasedOther)
	}
	return ""
}

func ghostTasks(gs []GhostSlot) []string {
	var out []string
	for _, g := range gs {
		if !slices.Contains(out, g.Task) {
			out = append(out, g.Task)
		}
	}
	return out
}

// ---------- the watch ----------

// WatchDispatch checks every project's dispatch once (each scheduler tick). It heals what PM may heal
// itself, reports a stall once per cause, and says so when dispatch is back.
func (s *Store) WatchDispatch() error {
	rows, err := s.ReadDB(context.Background(), "sweep.dispatch_watch", "").query("SELECT id FROM projects WHERE " + realProject + " ORDER BY id")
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
	var errs []error
	for _, p := range projects {
		if err := s.watchProject(p); err != nil {
			errs = append(errs, fmt.Errorf("dispatch watch %s: %w", p, err))
		}
	}
	return errors.Join(errs...)
}

func (s *Store) watchProject(projectID string) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		d, err := s.diagnoseTx(tx, projectID, now)
		if err != nil {
			return err
		}
		if d.Cause == StallGhostSlots {
			// Within PM's own reach: release them right away, then tell (no report to the person).
			h, err := s.healTx(tx, projectID, now)
			if err != nil {
				return err
			}
			if len(h.Released)+h.ReleasedOther > 0 {
				return say(tx, now, projectID, "pm", chatLine{Text: h.Text, Detail: h.detail(), TaskID: h.lead()})
			}
		}
		var oldKey string
		var reportedAt int64
		err = tx.QueryRow("SELECT cause, reported_at FROM dispatch_stalls WHERE project_id=?", projectID).Scan(&oldKey, &reportedAt)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if !d.Stalled {
			if oldKey == "" {
				return nil
			}
			if _, err := tx.Exec("DELETE FROM dispatch_stalls WHERE project_id=?", projectID); err != nil {
				return err
			}
			return postPMProactive(tx, now, projectID, recoveredLine(tx, projectID, reportedAt), "", "")
		}
		if d.Key == oldKey {
			return nil // already told, cause unchanged
		}
		text, detail := d.stallLine()
		if _, err := tx.Exec(`INSERT INTO dispatch_stalls(project_id, cause, reported_at, detail) VALUES(?,?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET cause=excluded.cause, reported_at=excluded.reported_at, detail=excluded.detail`,
			projectID, d.Key, now, detail); err != nil {
			return err
		}
		lead := ""
		if len(d.Tasks) > 0 {
			lead = d.Tasks[0]
		}
		return postPMAlert(tx, now, projectID, chatLine{Text: text, Detail: detail, TaskID: lead})
	})
}

// stallLine is the one sentence "dispatch stopped, the cause is X, please run Y", and its folded detail.
func (d *DispatchDiagnosis) stallLine() (text, detail string) {
	text = fmt.Sprintf("派工停了，原因是%s，%d 个排队运行派不出去", d.Reason, d.Affected)
	if d.Command != "" {
		text += fmt.Sprintf("，需要你在%s上执行 `%s`", d.Machine, d.Command)
	}
	text += "。"
	lines := []string{"判定依据："}
	if d.Next != nil {
		lines = append(lines, "接口："+NextEndpoint, fmt.Sprintf("返回：%d，连续 %d 次", d.Next.Status, d.Next.Count), "报错原文："+d.Next.Error)
	}
	lines = append(lines, fmt.Sprintf("受影响的排队运行：%d 个（%s）", d.Affected, strings.Join(d.Tasks, "、")))
	if d.Waiting > 0 {
		lines = append(lines, fmt.Sprintf("另有 %d 个在等依赖、额度或槽位，不算在内", d.Waiting))
	}
	lines = append(lines, d.Evidence...)
	return text, strings.Join(lines, "\n")
}

func recoveredLine(tx *sql.Tx, projectID string, since int64) string {
	var task string
	tx.QueryRow(`SELECT r.task_id FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.started>=?
		ORDER BY r.started DESC LIMIT 1`, projectID, since).Scan(&task)
	if task != "" {
		return "派工恢复了，" + task + " 已经开始跑。"
	}
	return "之前说的派工停摆已经解除，现在没有派不出去的运行了。"
}
