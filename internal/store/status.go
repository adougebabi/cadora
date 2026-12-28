package store

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"cadora/internal/model"
)

// ProjectStatus is what PM looks at to answer "how is it going / why is nothing moving": where work
// runs, what holds the queue, what waits on the person, and what went wrong lately.
type ProjectStatus struct {
	Spaces []StatusSpace `json:"spaces"`
	// RunningRuns counts this project's live runs (developing, verifying, merging) — the same number
	// the board's 运行中 and the space page's occupancy show (T-232).
	RunningRuns      int             `json:"runningRuns"`
	Today            StatusSpend     `json:"today"`
	WaitingOnPerson  StatusPile      `json:"waitingOnPerson"`
	TaskCounts       map[string]int  `json:"taskCounts"` // by state, open tasks only
	DependencyErrors []StatusWaiting `json:"dependencyErrors,omitempty"`
	Queued           []StatusWaiting `json:"queued"`     // queued tasks in queue order, with why each has not started
	QueuedRuns       int             `json:"queuedRuns"` // runs actually queued, whether or not they have a waiting text
	RecentProblems   []StatusProblem `json:"recentProblems"`
}

type StatusSpace struct {
	Name      string `json:"name"`
	State     string `json:"state"`
	Slots     int    `json:"slots"`
	Available *int   `json:"available"` // 当前可用
	// Running lists this project's runs on the space only (T-744). Worker slots the space shares with
	// other projects are counted apart: ProjectSlots says how many are this project's, how many other
	// projects occupy, and how many runs cannot be told apart (their runs are in OtherRuns).
	// OtherRuns carry no task number, title or project ID (T-756): PM sees that a slot is taken and
	// for how long, never which other project's task it is.
	Running      []StatusRunning         `json:"running"`
	ProjectSlots model.SpaceProjectSlots `json:"projectSlots"`
	// OtherNote spells the other projects' share out: 被其他项目占用 N (empty when none).
	OtherNote string          `json:"otherNote,omitempty"`
	OtherRuns []StatusRunning `json:"otherRuns,omitempty"`
	Engines   []string        `json:"engines"` // "Claude Code: ok", "Codex: 限流到 05:25"
	// Dispatch is how taking work (/space/v1/next) goes for this space, apart from engine limits.
	Dispatch StatusDispatch `json:"dispatch"`
}

// StatusDispatch tells "the space cannot take work" (the dispatch endpoint fails) apart from
// "the engine is limited". /healthz only says the server is alive; this says whether /next works.
type StatusDispatch struct {
	State       string `json:"state"`       // ok, failing (DispatchFailAfter failures in a row), unknown
	Summary     string `json:"summary"`     // one sentence for people
	Failures    int    `json:"failures"`    // consecutive failed /next requests
	LastError   string `json:"lastError"`   // the last /next error, "" when none since the server started
	LastErrorAt string `json:"lastErrorAt"` // when, "未知" when none
	LastOKAt    string `json:"lastOkAt"`    // the last normal /next answer (204 included), "未知" when none
}

type StatusRunning struct {
	Project    string `json:"project"` // project ID, or model.UnknownProject
	Task       string `json:"task"`
	Title      string `json:"title"`
	Kind       string `json:"kind"`
	Minutes    int    `json:"minutes"`    // since it started
	QuietMins  int    `json:"quietMins"`  // since the last log line
	MaybeStuck bool   `json:"maybeStuck"` // quiet for a while
}

type StatusSpend struct {
	Cost   float64 `json:"cost"`
	Budget float64 `json:"budget"`
	Runs   int     `json:"runs"`
}

type StatusPile struct {
	Count int      `json:"count"`
	Cap   int      `json:"cap"` // new dev/design work pauses at this many
	Items []string `json:"items"`
}

type StatusWaiting struct {
	Task    string `json:"task"`
	Title   string `json:"title"`
	State   string `json:"state"`
	Waiting string `json:"waiting"`
}

type StatusProblem struct {
	Task    string `json:"task"`
	Kind    string `json:"kind"`
	State   string `json:"state"` // failed, lost, suspended
	Summary string `json:"summary"`
	Ago     string `json:"ago"`
}

// Status gathers a project's ProjectStatus.
func (s *Store) Status(projectID string) (*ProjectStatus, error) {
	return s.ReadDB(context.Background(), "status", projectID).Status(projectID)
}

func (s DBReader) Status(projectID string) (*ProjectStatus, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	out := &ProjectStatus{TaskCounts: map[string]int{}, Spaces: []StatusSpace{}, Queued: []StatusWaiting{}, RecentProblems: []StatusProblem{}}

	spaces, err := s.Spaces()
	if err != nil {
		return nil, err
	}
	for _, sp := range spaces {
		// A space serves the project when it is assigned to it, named in its dev/verify spaces, or is
		// running its work right now (T-232: PM saw no spaces while runs had just started).
		if !servesProject(sp, p, projectID) {
			continue
		}
		ss := StatusSpace{Name: sp.Name, State: sp.State, Slots: sp.Slots, Running: []StatusRunning{}, Engines: []string{},
			ProjectSlots: sp.SlotsFor(projectID)}
		if share := projectShareOnSpace(sp, projectID); share != nil {
			ss.Available = &share.Available
		}
		for _, r := range sp.Running {
			run := StatusRunning{Project: r.ProjectID, Task: r.TaskID, Title: r.Title, Kind: r.Kind,
				Minutes: int((now - r.StartedAt) / 60_000), QuietMins: int((now - r.LastActivity) / 60_000), MaybeStuck: r.Stalled}
			if !r.ProjectKnown {
				run.Project = model.UnknownProject
			}
			if r.ProjectKnown && r.ProjectID == projectID {
				out.RunningRuns++
				ss.Running = append(ss.Running, run)
			} else {
				ss.OtherRuns = append(ss.OtherRuns, anonymousRun(run))
			}
		}
		ss.OtherNote = OtherProjectsNote(ss.ProjectSlots)
		for _, e := range sp.Engines {
			line := e.Name + ": " + e.State
			if e.State == "limited" {
				line = e.Name + ": " + s.limitHint(e.LimitReason, e.Until, e.LimitReset)
			}
			ss.Engines = append(ss.Engines, line)
		}
		ss.Dispatch = dispatchStatus(s.Dispatch(sp.ID), now)
		out.Spaces = append(out.Spaces, ss)
	}
	if err := s.scan(`SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0`, []any{projectID}, &out.QueuedRuns); err != nil {
		return nil, err
	}

	tx, finish, err := s.begin()
	if err != nil {
		return nil, err
	}
	sp, err := readSpend(tx, projectID, s.day(now))
	finish(err)
	if err != nil {
		return nil, err
	}
	out.Today = StatusSpend{Cost: sp.Cost, Budget: p.Settings.DailyBudget, Runs: sp.Runs}

	tasks, err := s.Tasks(projectID)
	if err != nil {
		return nil, err
	}
	out.WaitingOnPerson.Cap = p.Settings.HumanWipCap
	out.WaitingOnPerson.Items = []string{}
	byQueue := map[int]StatusWaiting{}
	var positions []int
	for _, t := range tasks {
		if t.Kind == "parent" || t.State == "done" || t.State == "canceled" {
			continue
		}
		out.TaskCounts[t.State]++
		if t.State == "awaiting_approval" && t.PrototypeID != "" && s.PrototypeGate(t.PrototypeID) == gatePending ||
			t.State == "awaiting_merge" && hasFlag(&t, flagMergeReview) {
			// Held for PM's review: not on his desk yet (prototype_gate.go).
		} else if t.State == "awaiting_merge" || t.State == "awaiting_approval" {
			out.WaitingOnPerson.Items = append(out.WaitingOnPerson.Items, t.ID+" "+t.Title+"（"+map[string]string{"awaiting_merge": "待合并", "awaiting_approval": "原型待确认"}[t.State]+"）")
		}
		if t.Waiting != "" {
			item := StatusWaiting{Task: t.ID, Title: t.Title, State: t.State, Waiting: t.Waiting}
			if t.QueueWait == "dependency_error" {
				out.DependencyErrors = append(out.DependencyErrors, item)
				continue
			}
			byQueue[t.QueuePos] = item
			positions = append(positions, t.QueuePos)
		}
	}
	sort.Ints(positions)
	for _, pos := range positions {
		if len(out.Queued) == 12 {
			break
		}
		out.Queued = append(out.Queued, byQueue[pos])
	}
	rows, err := s.query("SELECT question FROM decisions WHERE project_id=? AND state='open' AND COALESCE(kind,'')<>'pm' ORDER BY created", projectID)
	if err == nil {
		for rows.Next() {
			var q string
			rows.Scan(&q)
			out.WaitingOnPerson.Items = append(out.WaitingOnPerson.Items, "决策："+truncate(q, 60))
		}
		rows.Close()
	}
	out.WaitingOnPerson.Count = len(out.WaitingOnPerson.Items)

	rows, err = s.query(`SELECT r.task_id, r.kind, r.state, r.summary, COALESCE(NULLIF(r.ended,0), r.started) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state IN ('failed','lost','suspended') AND COALESCE(NULLIF(r.ended,0), r.started) > ?
		ORDER BY COALESCE(NULLIF(r.ended,0), r.started) DESC LIMIT 8`, projectID, now-(24*time.Hour).Milliseconds())
	if err == nil {
		for rows.Next() {
			var pr StatusProblem
			var at int64
			rows.Scan(&pr.Task, &pr.Kind, &pr.State, &pr.Summary, &at)
			pr.Summary = truncate(pr.Summary, 160)
			pr.Ago = agoText(now - at)
			out.RecentProblems = append(out.RecentProblems, pr)
		}
		rows.Close()
	}
	return out, nil
}

func dispatchStatus(h DispatchHealth, now int64) StatusDispatch {
	at := func(ms int64) string {
		if ms == 0 {
			return "未知"
		}
		return agoText(now - ms)
	}
	d := StatusDispatch{State: "ok", Failures: h.Failures, LastError: truncate(h.LastError, 300),
		LastErrorAt: at(h.LastErrorAt), LastOKAt: at(h.LastOK)}
	switch {
	case h.Abnormal():
		d.State = "failing"
		d.Summary = fmt.Sprintf("派工异常：连续 %d 次领活失败（派工接口返回 %d），不是引擎限额，最近一次在 %s", h.Failures, h.LastStatus, d.LastErrorAt)
	case h.LastOK == 0 && h.LastErrorAt == 0:
		d.State = "unknown"
		d.Summary = "服务启动后还没收到这台空间的领活请求"
	case h.Failures > 0:
		d.Summary = fmt.Sprintf("最近领活失败 %d 次（%s），还在重试", h.Failures, d.LastErrorAt)
	default:
		d.Summary = "领活正常，最近一次 " + d.LastOKAt
	}
	return d
}

func agoText(ms int64) string {
	m := ms / 60_000
	switch {
	case m < 1:
		return "刚刚"
	case m < 60:
		return strconv.Itoa(int(m)) + " 分钟前"
	default:
		return strconv.Itoa(int(m/60)) + " 小时前"
	}
}

// OtherProjectRun is what PM is told about the project of a run that is not its own (T-756).
const OtherProjectRun = "其他项目"

// anonymousRun keeps how long a run of another project has held a slot, without its task number, title
// or project: PM's context stays within its own project. A run whose project cannot be told keeps its
// task number (there is no other project to leak, and it may be a stuck slot to look into).
func anonymousRun(r StatusRunning) StatusRunning {
	if r.Project == model.UnknownProject {
		return r
	}
	r.Project, r.Task, r.Title = OtherProjectRun, "", ""
	return r
}

// OtherProjectsNote is the sentence for the slots other projects hold on a space (T-756), kept apart
// from the project's own count; runs whose project cannot be told are named apart too.
func OtherProjectsNote(ps model.SpaceProjectSlots) string {
	var parts []string
	if ps.OtherProjects > 0 {
		parts = append(parts, fmt.Sprintf("被其他项目占用 %d", ps.OtherProjects))
	}
	if ps.Unknown > 0 {
		parts = append(parts, fmt.Sprintf("归属未知 %d", ps.Unknown))
	}
	return strings.Join(parts, "，")
}

// servesProject: the space is assigned to the project, named in its dev/verify spaces, or is running its
// work right now (T-232: PM saw no spaces while runs had just started).
func servesProject(sp model.Space, p *model.Project, projectID string) bool {
	st := p.Settings
	assigned := contains(sp.Projects, projectID)
	mine := projectShareOnSpace(sp, projectID) != nil || contains(st.DevSpaces, sp.ID) || contains(st.VerifySpaces, sp.ID) || assigned && len(st.DevSpaces) == 0
	for _, r := range sp.Running {
		mine = mine || r.ProjectKnown && r.ProjectID == projectID
	}
	return mine
}
