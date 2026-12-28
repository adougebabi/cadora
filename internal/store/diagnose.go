package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"cadora/internal/model"
)

// PM's read-only diagnosis (T-170): when the queue does not move PM looks at the
// scheduler, the dispatch endpoint, spaces and slots, engine quota judgements and run logs itself, without
// dispatching a bot (a bot needs dispatch to run, so that would deadlock).
//
// Health covers dispatch, not just the control plane (the 12-13 outage: the control plane answered, but
// /space/v1/next kept failing with 500 for 9 hours). Anything that cannot be read is reported as
// unavailable with the reason; it never shows up as an empty, healthy-looking section.

const (
	// NextEndpoint is the dispatch endpoint spaces poll for work.
	NextEndpoint = "POST /space/v1/next"
	// NextFailStreak consecutive 5xx answers from NextEndpoint make dispatch unhealthy.
	NextFailStreak = 3
	// DispatchStallAfter: dispatchable ready tasks and no new run for this long make dispatch unhealthy.
	DispatchStallAfter = 10 * time.Minute
	// SweepStallAfter: the clock tick (every 15 s) has not completed for this long.
	SweepStallAfter = 2 * time.Minute
)

// Diagnosis causes. PM tells at a glance which side failed.
const (
	CauseNextError      = "next_error"      // 拉起了但 /next 报错：spaces ask for work, the dispatch endpoint fails
	CauseNotDispatching = "not_dispatching" // 调度没拉起：nothing errors, but no run gets started
)

// diagState is in-memory: it must keep working when the database does not.
type diagState struct {
	mu sync.Mutex
	c  diagCounters
}

type diagCounters struct {
	since int64 // when this process started recording

	sweepAt, sweepOKAt     int64
	sweepErr               string
	sweepStreak            int
	sweepFirstErr          int64
	nextAt, nextOKAt       int64
	nextHandedAt           int64 // the last time /next handed out a run
	nextStreak             int   // consecutive 5xx
	nextFirstErr, nextLast int64
	nextErr                string
	nextStatus             int
	nextErrTotal           int
}

func (d *diagState) noteSweep(now int64, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	c := &d.c
	c.sweepAt = now
	if err == nil {
		c.sweepOKAt, c.sweepErr, c.sweepStreak, c.sweepFirstErr = now, "", 0, 0
		return
	}
	if c.sweepStreak == 0 {
		c.sweepFirstErr = now
	}
	c.sweepStreak++
	c.sweepErr = truncate(err.Error(), 300)
}

// NoteNext records how one call to the dispatch endpoint ended: its HTTP status, the error behind a
// failure (the real one — the response only says "internal error"), and whether it handed out a run.
func (s *Store) NoteNext(status int, err error, handedOut bool) {
	now := s.now()
	s.diag.mu.Lock()
	defer s.diag.mu.Unlock()
	d := &s.diag.c
	d.nextAt = now
	if status < 500 {
		d.nextOKAt, d.nextStreak, d.nextFirstErr = now, 0, 0
		if handedOut {
			d.nextHandedAt = now
		}
		return
	}
	if d.nextStreak == 0 {
		d.nextFirstErr = now
	}
	d.nextStreak++
	d.nextErrTotal++
	d.nextLast, d.nextStatus = now, status
	msg := fmt.Sprintf("HTTP %d", status)
	if err != nil {
		msg += "：" + err.Error()
	}
	d.nextErr = truncate(msg, 300)
}

// Diagnosis is one look at whether work can get dispatched.
type Diagnosis struct {
	// Verdict: healthy, unhealthy, or unknown (something could not be read, so it cannot be called healthy).
	Verdict string `json:"verdict"`
	// Cause when unhealthy: next_error (拉起了但 /next 报错) or not_dispatching (调度没拉起).
	Cause     string `json:"cause,omitempty"`
	CauseText string `json:"causeText,omitempty"`
	Headline  string `json:"headline"`
	CheckedAt string `json:"checkedAt"`

	Issues      []DiagIssue `json:"issues"`
	Unavailable []string    `json:"unavailable,omitempty"` // what could not be read, and why

	Scheduler DiagScheduler `json:"scheduler"`
	Dispatch  DiagDispatch  `json:"dispatch"`
	Spaces    *DiagSpaces   `json:"spaces,omitempty"` // nil: unavailable (see Unavailable)
}

// DiagIssue locates one problem: which endpoint or loop, the error, when it first and last appeared.
type DiagIssue struct {
	Cause     string `json:"cause"`
	Endpoint  string `json:"endpoint"`
	Error     string `json:"error"`
	FirstSeen string `json:"firstSeen,omitempty"`
	LastSeen  string `json:"lastSeen,omitempty"`
	Count     int    `json:"count,omitempty"`
}

type DiagScheduler struct {
	// LastAdvance is the last time the clock tick (Sweep: offline spaces, lost runs, quota resets) completed.
	LastAdvance    string `json:"lastAdvance"`
	LastAttempt    string `json:"lastAttempt,omitempty"`
	ErrorStreak    int    `json:"errorStreak,omitempty"`
	LastError      string `json:"lastError,omitempty"`
	RecordingSince string `json:"recordingSince"` // records start when the control plane starts
}

type DiagDispatch struct {
	Endpoint      string `json:"endpoint"`
	LastCall      string `json:"lastCall"`
	LastOK        string `json:"lastOK"`
	LastHandedOut string `json:"lastHandedOut"`
	ErrorStreak   int    `json:"errorStreak"` // consecutive 5xx right now
	FirstError    string `json:"firstError,omitempty"`
	LastError     string `json:"lastError,omitempty"`
	LastErrorAt   string `json:"lastErrorAt,omitempty"`
	// From the database (empty strings with ReadError set when it could not be read).
	LastRunStarted string   `json:"lastRunStarted,omitempty"` // the newest run of this project that started
	ReadyTasks     []string `json:"readyTasks,omitempty"`     // ready and not held by dependencies or quota
	ReadySince     string   `json:"readySince,omitempty"`
	ReadError      string   `json:"readError,omitempty"`
}

type DiagSpaces struct {
	Total      int         `json:"total"`
	Online     int         `json:"online"`
	Slots      int         `json:"slots"`
	SlotsUsed  int         `json:"slotsUsed"`
	Runners    int         `json:"runners"`    // running runs whose space still reports on them
	LostRunner int         `json:"lostRunner"` // running runs without a heartbeat for RunLostAfter
	Items      []DiagSpace `json:"items"`
}

type DiagSpace struct {
	Name      string `json:"name"`
	State     string `json:"state"`
	Heartbeat string `json:"heartbeat"`
	Slots     int    `json:"slots"`
	SlotsUsed int    `json:"slotsUsed"`
	// ProjectSlots splits SlotsUsed for this project (T-756): its own runs, other projects' and unknown
	// ones; OtherNote says 被其他项目占用 N. Runs of other projects carry no task or run ID.
	ProjectSlots model.SpaceProjectSlots `json:"projectSlots"`
	OtherNote    string                  `json:"otherNote,omitempty"`
	Running      []DiagRunner            `json:"running"`
}

type DiagRunner struct {
	Project   string `json:"project"` // the run's project ID, or model.UnknownProject (T-744)
	Run       string `json:"run,omitempty"`
	Task      string `json:"task,omitempty"`
	Kind      string `json:"kind"`
	Started   string `json:"started"`
	Heartbeat string `json:"heartbeat"`
	QuietMins int    `json:"quietMins"`
	Alive     bool   `json:"alive"`
}

func (s *Store) diagTime(ms int64) string {
	if ms <= 0 {
		return ""
	}
	at := atBeijing(ms, "01-02 15:04:05")
	return at + "（" + agoText(s.now()-ms) + "）"
}

func (s *Store) diagTimeOr(ms int64, none string) string {
	if ms <= 0 {
		return none
	}
	return s.diagTime(ms)
}

// Diagnose looks at whether this project's work can get dispatched. It only reads.
func (s *Store) Diagnose(projectID string) *Diagnosis {
	now := s.now()
	out := &Diagnosis{Issues: []DiagIssue{}, CheckedAt: s.diagTime(now)}

	s.diag.mu.Lock()
	snap := s.diag.c
	s.diag.mu.Unlock()
	since := s.diagTimeOr(snap.since, "未知")
	none := "控制面这次启动（" + since + "）以来没有记录"

	out.Scheduler = DiagScheduler{RecordingSince: since, LastAdvance: s.diagTimeOr(snap.sweepOKAt, none),
		ErrorStreak: snap.sweepStreak, LastError: snap.sweepErr}
	if snap.sweepAt != snap.sweepOKAt {
		out.Scheduler.LastAttempt = s.diagTime(snap.sweepAt)
	}
	out.Dispatch = DiagDispatch{Endpoint: NextEndpoint, LastCall: s.diagTimeOr(snap.nextAt, none),
		LastOK: s.diagTimeOr(snap.nextOKAt, none), LastHandedOut: s.diagTimeOr(snap.nextHandedAt, none),
		ErrorStreak: snap.nextStreak}
	if snap.nextStreak > 0 {
		out.Dispatch.FirstError, out.Dispatch.LastError, out.Dispatch.LastErrorAt = s.diagTime(snap.nextFirstErr), snap.nextErr, s.diagTime(snap.nextLast)
	}

	// 拉起了但 /next 报错.
	if snap.nextStreak >= NextFailStreak {
		out.Issues = append(out.Issues, DiagIssue{Cause: CauseNextError, Endpoint: NextEndpoint, Error: snap.nextErr,
			FirstSeen: s.diagTime(snap.nextFirstErr), LastSeen: s.diagTime(snap.nextLast), Count: snap.nextStreak})
	}
	// 调度没拉起: the clock tick fails or stopped.
	switch {
	case snap.sweepStreak > 0 && (snap.sweepOKAt == 0 || now-snap.sweepOKAt > SweepStallAfter.Milliseconds()):
		out.Issues = append(out.Issues, DiagIssue{Cause: CauseNotDispatching, Endpoint: "调度循环（Sweep，每 15 秒）",
			Error: snap.sweepErr, FirstSeen: s.diagTime(snap.sweepFirstErr), LastSeen: s.diagTime(snap.sweepAt), Count: snap.sweepStreak})
	case snap.sweepAt > 0 && now-snap.sweepAt > SweepStallAfter.Milliseconds():
		out.Issues = append(out.Issues, DiagIssue{Cause: CauseNotDispatching, Endpoint: "调度循环（Sweep，每 15 秒）",
			Error: "调度循环停了：最后一次推进在 " + s.diagTime(snap.sweepAt) + "，之后再没有跑过", FirstSeen: s.diagTime(snap.sweepAt + SweepStallAfter.Milliseconds())})
	case snap.sweepAt == 0 && snap.since > 0 && now-snap.since > SweepStallAfter.Milliseconds():
		out.Issues = append(out.Issues, DiagIssue{Cause: CauseNotDispatching, Endpoint: "调度循环（Sweep，每 15 秒）",
			Error: "控制面启动后调度循环一次都没跑过", FirstSeen: s.diagTime(snap.since + SweepStallAfter.Milliseconds())})
	}

	// Spaces, slots, runners.
	if sp, err := s.diagSpaces(projectID, now); err != nil {
		out.Unavailable = append(out.Unavailable, "空间与槽位：取不到（读数据库失败："+err.Error()+"）")
	} else {
		out.Spaces = sp
	}

	// Ready tasks that nothing picks up.
	if err := s.diagReady(projectID, now, out, snap); err != nil {
		out.Dispatch.ReadError = "取不到：" + err.Error()
		out.Unavailable = append(out.Unavailable, "ready 任务与最近一次运行：取不到（读数据库失败："+err.Error()+"）")
	}

	s.diagVerdict(out)
	return out
}

func (s *Store) diagSpaces(projectID string, now int64) (*DiagSpaces, error) {
	spaces, err := s.Spaces()
	if err != nil {
		return nil, err
	}
	hb := map[string]int64{}
	rows, err := s.db.Query("SELECT id, heartbeat FROM runs WHERE state='running'")
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		var at int64
		if err := rows.Scan(&id, &at); err != nil {
			rows.Close()
			return nil, err
		}
		hb[id] = at
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := &DiagSpaces{Items: []DiagSpace{}}
	for _, sp := range spaces {
		if !contains(sp.Projects, projectID) {
			continue
		}
		ds := DiagSpace{Name: sp.Name, State: sp.State, Heartbeat: s.diagTimeOr(sp.LastSeen, "从没连上过"), Slots: sp.Slots, SlotsUsed: sp.SlotsUsed,
			ProjectSlots: sp.SlotsFor(projectID), Running: []DiagRunner{}}
		ds.OtherNote = OtherProjectsNote(ds.ProjectSlots)
		out.Total++
		if sp.State == "online" {
			out.Online++
		}
		out.Slots += sp.Slots
		out.SlotsUsed += sp.SlotsUsed
		for _, r := range sp.Running {
			beat := hb[r.RunID]
			alive := beat >= now-RunLostAfter.Milliseconds()
			if alive {
				out.Runners++
			} else {
				out.LostRunner++
			}
			runner := DiagRunner{Project: r.ProjectID, Run: r.RunID, Task: r.TaskID, Kind: r.Kind, Started: s.diagTime(r.StartedAt),
				Heartbeat: s.diagTimeOr(beat, "没有心跳"), QuietMins: int((now - r.LastActivity) / 60_000), Alive: alive}
			switch {
			case !r.ProjectKnown:
				runner.Project = model.UnknownProject // kept with its IDs: no project to leak, and it may be a stuck slot
			case r.ProjectID != projectID:
				// Another project's run (T-756): PM sees the slot is taken, not which task holds it.
				runner.Project, runner.Run, runner.Task = OtherProjectRun, "", ""
			}
			ds.Running = append(ds.Running, runner)
		}
		out.Items = append(out.Items, ds)
	}
	return out, nil
}

func (s *Store) diagReady(projectID string, now int64, out *Diagnosis, snap diagCounters) error {
	tasks, err := s.Tasks(projectID)
	if err != nil {
		return err
	}
	var lastStart sql.NullInt64
	if err := s.db.QueryRow(`SELECT MAX(r.started) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.project_id=? AND r.started>0`, projectID).Scan(&lastStart); err != nil {
		return err
	}
	var readySince int64
	var ready []string
	for _, t := range tasks {
		// Held tasks (dependencies, quota) sit in the queue's waiting zone on purpose.
		if t.Kind == "parent" || t.State != "ready" || t.QueueWait != "" {
			continue
		}
		ready = append(ready, t.ID)
		if readySince == 0 || t.UpdatedAt < readySince {
			readySince = t.UpdatedAt
		}
	}
	sort.Strings(ready)
	out.Dispatch.ReadyTasks = ready
	out.Dispatch.LastRunStarted = s.diagTimeOr(lastStart.Int64, "这个项目还没有运行开始过")
	if len(ready) == 0 {
		return nil
	}
	out.Dispatch.ReadySince = s.diagTime(readySince)
	stalled := max(readySince, lastStart.Int64)
	if now-stalled <= DispatchStallAfter.Milliseconds() {
		return nil
	}
	if len(out.Issues) > 0 && out.Issues[0].Cause == CauseNextError {
		return nil // the failing endpoint already explains why nothing starts
	}
	why := fmt.Sprintf("%s 等 %d 个任务 ready 已超过 %d 分钟，期间没有新运行被拉起", strings.Join(firstN(ready, 3), "、"), len(ready), int(DispatchStallAfter.Minutes()))
	switch {
	case snap.nextAt == 0 || now-snap.nextAt > SpaceOfflineAfter.Milliseconds():
		why += "；" + NextEndpoint + " 最近没有收到请求（最后一次：" + s.diagTimeOr(snap.nextAt, "没有记录") + "），空间可能没在领活"
	case out.Spaces != nil && out.Spaces.Slots > 0 && out.Spaces.SlotsUsed >= out.Spaces.Slots:
		why += fmt.Sprintf("；空间在领活但槽位全满（%d/%d），看槽位上的运行是否卡住", out.Spaces.SlotsUsed, out.Spaces.Slots)
	default:
		why += "；" + NextEndpoint + " 正常应答但没有派出运行，看 ready 任务的排队原因（bot、引擎、空间是否匹配）"
	}
	out.Issues = append(out.Issues, DiagIssue{Cause: CauseNotDispatching, Endpoint: NextEndpoint + "（派工）", Error: why,
		FirstSeen: s.diagTime(stalled + DispatchStallAfter.Milliseconds())})
	return nil
}

func firstN(xs []string, n int) []string {
	if len(xs) > n {
		return xs[:n]
	}
	return xs
}

func (s *Store) diagVerdict(out *Diagnosis) {
	if len(out.Issues) > 0 {
		out.Verdict = "unhealthy"
		out.Cause = out.Issues[0].Cause
		for _, is := range out.Issues {
			if is.Cause == CauseNextError {
				out.Cause = CauseNextError
			}
		}
		first := out.Issues[0]
		for _, is := range out.Issues {
			if is.Cause == out.Cause {
				first = is
				break
			}
		}
		if out.Cause == CauseNextError {
			out.CauseText = "拉起了但 /next 报错"
			out.Headline = fmt.Sprintf("派工不健康：空间在领活，但 %s 连续 %d 次返回 5xx（首次 %s），报错：%s", first.Endpoint, first.Count, first.FirstSeen, first.Error)
		} else {
			out.CauseText = "调度没拉起"
			out.Headline = "派工不健康：调度没拉起——" + first.Endpoint + "：" + first.Error
		}
		return
	}
	if len(out.Unavailable) > 0 {
		out.Verdict = "unknown"
		out.Headline = "有数据取不到，不能判定派工正常：" + strings.Join(out.Unavailable, "；")
		return
	}
	out.Verdict = "healthy"
	out.Headline = "派工正常"
	if sp := out.Spaces; sp != nil {
		out.Headline += fmt.Sprintf("：%d/%d 个空间在线，槽位 %d/%d 已占", sp.Online, sp.Total, sp.SlotsUsed, sp.Slots)
		if sp.Total == 0 {
			out.Headline = "派工正常，但这个项目没有分配空间，任务没有地方跑"
		}
	}
}

// EngineQuota is one engine account's quota judgement with its evidence.
type EngineQuota struct {
	Space   string `json:"space"`
	Engine  string `json:"engine"`
	State   string `json:"state"`   // ok, limited
	Limited bool   `json:"limited"` // blocked right now
	Reason  string `json:"reason,omitempty"`
	Until   string `json:"until,omitempty"`
	// Basis is the last recorded judgement: which run, what the engine said, when it was recorded.
	Basis *QuotaBasis `json:"basis"`
	// Released says whether the last judgement still holds and how it ended.
	Released     bool   `json:"released"`
	ReleasedHow  string `json:"releasedHow,omitempty"`
	BasisMissing string `json:"basisMissing,omitempty"`
}

type QuotaBasis struct {
	Run        string `json:"run"`
	Task       string `json:"task"`
	Source     string `json:"source"`
	Error      string `json:"error"` // the engine's own words, shortened
	Account    string `json:"account,omitempty"`
	Window     string `json:"window,omitempty"`
	RecordedAt string `json:"recordedAt"`
	RetryAt    string `json:"retryAt,omitempty"`
	ResetAt    string `json:"resetAt,omitempty"`
	LocalPause bool   `json:"localPause,omitempty"` // repeated quick failures, not a quota answer
}

// EngineQuotas lists the quota judgement of every engine account on the project's spaces, optionally
// only those whose engine name contains engine. An error means it could not be read; no rows with a nil
// error means there is no such account.
func (s *Store) EngineQuotas(projectID, engine string) ([]EngineQuota, error) {
	spaces, err := s.Spaces()
	if err != nil {
		return nil, err
	}
	now := s.now()
	out := []EngineQuota{}
	for _, sp := range spaces {
		if !contains(sp.Projects, projectID) {
			continue
		}
		for _, e := range sp.Engines {
			if engine != "" && !strings.Contains(strings.ToLower(e.Name), strings.ToLower(engine)) {
				continue
			}
			q := EngineQuota{Space: sp.Name, Engine: e.Name, State: e.State, Limited: e.State == "limited" && e.Until > now}
			if e.State == "limited" {
				q.Reason, q.Until = e.LimitReason, s.diagTime(e.Until)
			}
			var runID, task, raw, owner string
			err := s.db.QueryRow(`SELECT r.id, r.task_id, r.limit_record, COALESCE((SELECT project_id FROM tasks WHERE id=r.task_id),'') FROM runs r WHERE r.space_id=? AND r.engine=? AND r.limit_record<>''
				ORDER BY r.rowid DESC LIMIT 1`, sp.ID, e.Name).Scan(&runID, &task, &raw, &owner)
			if errors.Is(err, sql.ErrNoRows) {
				q.Released = !q.Limited
				q.BasisMissing = "没有找到额度判定记录（这个引擎在这台空间上没有被判过受限）"
				if e.State == "limited" {
					q.BasisMissing = "受限但没有找到对应运行的判定记录，可能是旧版本记下的；原因字段：" + firstNonEmpty(e.LimitReason, "未记录")
				}
				out = append(out, q)
				continue
			}
			if err != nil {
				return nil, err
			}
			if owner != "" && owner != projectID {
				// The account is shared: the judgement counts here too, whose task ran into it does not (T-801).
				runID, task = "", OtherProjectMention
			}
			var rec limitRecord
			decodeJSON(raw, &rec)
			q.Basis = &QuotaBasis{Run: runID, Task: task, Source: firstNonEmpty(rec.Source, "未记录"),
				Error: truncate(firstNonEmpty(rec.Raw, rec.RawEvent, "引擎没有给原始报错"), 300), Account: rec.Account, Window: rec.Window,
				RecordedAt: s.diagTimeOr(rec.CheckedAt, "未知"), RetryAt: s.diagTime(rec.RetryAt), LocalPause: rec.Failures > 0}
			if rec.ResetAt > rec.CheckedAt {
				q.Basis.ResetAt = s.diagTime(rec.ResetAt)
			}
			switch {
			case q.Limited:
				q.Released, q.ReleasedHow = false, "未解除，"+s.limitHint(e.LimitReason, e.Until, e.LimitReset)
			case len(e.Resets) > 0 && e.Resets[0].At >= rec.CheckedAt:
				r := e.Resets[0]
				q.Released, q.ReleasedHow = true, fmt.Sprintf("已由 %s 在 %s 手动解除", r.User, s.diagTime(r.At))
				if r.CanceledBy != "" {
					q.ReleasedHow += fmt.Sprintf("（解除记录已被 %s 在 %s 撤销）", r.CanceledBy, s.diagTime(r.CanceledAt))
				}
			case e.State == "limited":
				q.Released, q.ReleasedHow = false, "到了重试时间，等调度循环下一次检测后恢复"
			default:
				q.Released, q.ReleasedHow = true, "已到重试时间自动恢复"
				if rec.RetryAt > 0 {
					q.ReleasedHow += "（" + s.diagTime(rec.RetryAt) + "）"
				}
			}
			out = append(out, q)
		}
	}
	return out, nil
}

// TaskLogTail returns the last lines of the newest run of a task that actually ran. It fails with the
// reason when there is no such run or its log cannot be read, so "no lines" is never mistaken for a quiet run.
func (s *Store) TaskLogTail(taskID string, last int) (runID, state string, lines []string, err error) {
	rows, err := s.db.Query("SELECT id, state FROM runs WHERE task_id=? AND state<>'queued' ORDER BY rowid DESC LIMIT 1", taskID)
	if err != nil {
		return "", "", nil, fmt.Errorf("读运行记录失败：%w", err)
	}
	if rows.Next() {
		err = rows.Scan(&runID, &state)
	}
	rows.Close()
	if err != nil {
		return "", "", nil, fmt.Errorf("读运行记录失败：%w", err)
	}
	if runID == "" {
		return "", "", nil, fmt.Errorf("%s 还没有开始过的运行，没有日志", taskID)
	}
	lines, err = s.RunLog(runID, last)
	if err != nil {
		return runID, state, nil, fmt.Errorf("读 %s 的日志失败：%w", runID, err)
	}
	if len(lines) == 0 {
		if _, serr := os.Stat(s.logPath(runID)); errors.Is(serr, os.ErrNotExist) {
			return runID, state, nil, fmt.Errorf("%s 的日志文件不存在，空间可能还没上报日志，或日志已被清理", runID)
		}
		return runID, state, nil, fmt.Errorf("%s 的日志是空的，空间还没上报任何一行", runID)
	}
	return runID, state, lines, nil
}
