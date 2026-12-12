package store

import (
	"sort"
	"strconv"
	"time"
)

// ProjectStatus is what PM looks at to answer "how is it going / why is nothing moving": where work
// runs, what holds the queue, what waits on the person, and what went wrong lately.
type ProjectStatus struct {
	Spaces          []StatusSpace   `json:"spaces"`
	Today           StatusSpend     `json:"today"`
	WaitingOnPerson StatusPile      `json:"waitingOnPerson"`
	TaskCounts      map[string]int  `json:"taskCounts"` // by state, open tasks only
	Queued          []StatusWaiting `json:"queued"`     // queued tasks in queue order, with why each has not started
	RecentProblems  []StatusProblem `json:"recentProblems"`
}

type StatusSpace struct {
	Name    string          `json:"name"`
	State   string          `json:"state"`
	Slots   int             `json:"slots"`
	Running []StatusRunning `json:"running"`
	Engines []string        `json:"engines"` // "Claude Code: ok", "Codex: 限流到 05:25"
}

type StatusRunning struct {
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
		if !contains(sp.Projects, projectID) {
			continue
		}
		ss := StatusSpace{Name: sp.Name, State: sp.State, Slots: sp.Slots, Running: []StatusRunning{}, Engines: []string{}}
		for _, r := range sp.Running {
			ss.Running = append(ss.Running, StatusRunning{Task: r.TaskID, Title: r.Title, Kind: r.Kind,
				Minutes: int((now - r.StartedAt) / 60_000), QuietMins: int((now - r.LastActivity) / 60_000), MaybeStuck: r.Stalled})
		}
		for _, e := range sp.Engines {
			line := e.Name + ": " + e.State
			if e.State == "limited" {
				line = e.Name + ": " + s.limitHint(e.LimitReason, e.Until, e.LimitReset)
			}
			ss.Engines = append(ss.Engines, line)
		}
		out.Spaces = append(out.Spaces, ss)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	sp := spendTx(tx, projectID, s.day(now))
	tx.Rollback()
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
		if t.State == "awaiting_merge" || t.State == "awaiting_approval" {
			out.WaitingOnPerson.Items = append(out.WaitingOnPerson.Items, t.ID+" "+t.Title+"（"+map[string]string{"awaiting_merge": "待合并", "awaiting_approval": "原型待确认"}[t.State]+"）")
		}
		if t.Waiting != "" {
			byQueue[t.QueuePos] = StatusWaiting{Task: t.ID, Title: t.Title, State: t.State, Waiting: t.Waiting}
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
	rows, err := s.db.Query("SELECT question FROM decisions WHERE project_id=? AND state='open' AND COALESCE(kind,'')<>'pm' ORDER BY created", projectID)
	if err == nil {
		for rows.Next() {
			var q string
			rows.Scan(&q)
			out.WaitingOnPerson.Items = append(out.WaitingOnPerson.Items, "决策："+truncate(q, 60))
		}
		rows.Close()
	}
	out.WaitingOnPerson.Count = len(out.WaitingOnPerson.Items)

	rows, err = s.db.Query(`SELECT r.task_id, r.kind, r.state, r.summary, COALESCE(NULLIF(r.ended,0), r.started) FROM runs r JOIN tasks t ON t.id=r.task_id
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
