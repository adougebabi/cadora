package store

import (
	"database/sql"
	"encoding/json"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Retrospective digest (docs/pm-retro-plan.md, step 1). It reads what the flow already records about a period
// and sorts the trouble into kinds, each with the tasks and evidence behind it. It is pure SQL and Go: no
// model call. PM turns it into the written retrospective (what went wrong and why, what went well, what to
// change), so the counting is never left to the model.

// Retro thresholds.
const (
	RetroHotspotTasks   = 3 // a file changed by this many tasks in the period is a hotspot candidate
	RetroReworkHot      = 3 // a task sent back this many times in the period is a hotspot on its own
	RetroConflictRepeat = 2 // a task that hit merge conflicts this many times points at the process
	RetroRegressionMs   = 48 * 3600 * 1000
	retroListCap        = 12 // per kind, the costliest first: the digest stays a few KB
)

// Retro issue kinds. Each names where the cause most likely lies.
const (
	RetroConflictProcess = "conflict_process"     // one task conflicted again and again: branch lived too long, merge queue
	RetroConflictPlan    = "conflict_arrangement" // tasks running side by side conflicted on the same files: should be serial
	RetroHotspot         = "hotspot"              // the same target reopened again and again
	RetroReworkHeavy     = "rework_heavy"         // one task sent back RetroReworkHot+ times
	RetroPassedRejected  = "checks_passed_rejected"
	RetroPMMiss          = "pm_verdict_miss" // PM said pass (or recommended an option), the person chose otherwise
	RetroCheckRepeat     = "check_repeat"    // the same check failed on several tasks
	RetroCrossPlatform   = "cross_platform"  // a one-device task changed shared code, the other device needed a fix
	RetroEnvFailure      = "env_failure"     // send-backs caused by the environment (network, engine process, worktree), not the work
)

// RetroDigest is one period's trouble, sorted by cost within each kind.
type RetroDigest struct {
	ProjectID string         `json:"projectId"`
	Since     int64          `json:"since"`
	Until     int64          `json:"until"`
	Totals    RetroTotals    `json:"totals"`
	Issues    []RetroIssue   `json:"issues"`
	Anomalies map[string]int `json:"anomalies,omitempty"` // patrol findings first seen in the period, by kind
	Clean     []string       `json:"clean,omitempty"`     // done in the period with no rework and no conflict
	// RejectKinds counts his rejection notes in the period by kind (visual, requirement, regression,
	// process, other): what he still has to catch himself.
	RejectKinds map[string]int `json:"rejectKinds,omitempty"`
	// RegressionTests is how many kept criteria of tasks done in the period landed with a regression test
	// proved before and after the change; RejectKinds["regression"] is how many regressions he found.
	RegressionTests int `json:"regressionTests,omitempty"`
	// Spend is the period's model spend by purpose (work, verify, fix, pm, other); see retroSpend.
	Spend map[string]RetroSpend `json:"spend,omitempty"`
}

// RetroSpend is what one purpose cost in a period: USD (API-price estimate) and tokens in + out.
type RetroSpend struct {
	Cost   float64 `json:"cost"`
	Tokens int64   `json:"tokens"`
}

type RetroTotals struct {
	Tasks       int     `json:"tasks"`       // tasks with work in the period
	Done        int     `json:"done"`        // of those, done now
	Reworks     int     `json:"reworks"`     // send-backs in the period (all causes; hand-backs that "不算打回" excluded)
	ByPerson    int     `json:"byPerson"`    // of those, the person sent it back (merge card or prototype)
	EnvBacks    int     `json:"envBacks"`    // of those, caused by the environment rather than the work
	Conflicts   int     `json:"conflicts"`   // merge-queue conflict repairs (tasks' running totals)
	Cost        float64 `json:"cost"`        // USD of runs in the period (API-price estimate)
	ReworkCost  float64 `json:"reworkCost"`  // of that, runs after a task's first send-back in the period
	CostUnknown int     `json:"costUnknown"` // runs with no cost reported
}

// RetroIssue is one finding. Tasks are the evidence; Detail says what the code saw.
type RetroIssue struct {
	Kind     string   `json:"kind"`
	Subject  string   `json:"subject"`         // a file, a check id, a task id
	Files    []string `json:"files,omitempty"` // a hotspot's files in full (Subject names the first few)
	Tasks    []string `json:"tasks"`
	Detail   string   `json:"detail"`
	Feedback []string `json:"feedback,omitempty"` // the person's own words when sending it back
	Reworks  int      `json:"reworks,omitempty"`
	Cost     float64  `json:"cost,omitempty"`
}

type retroTask struct {
	id, kind, title, state     string
	labels, changed, conflicts []string
	reworkTotal, conflictCount int
	cost, reworkCost           float64
	first, firstBack, lastEnd  int64
	backs, personBacks         int
	envBacks                   int
	notes, envNotes            []string
}

// workBacks are the send-backs about the work itself, not the environment it ran in.
func (t *retroTask) workBacks() int { return t.backs - t.envBacks }

// Send-back causes, read from the note the flow writes on each rework dispatch line.
const (
	backSkip   = "skip"   // not a send-back: a conflict handed back "不算打回", or the person granting more tries
	backPerson = "person" // the person sent it back (merge card, or a prototype)
	backEnv    = "env"    // the environment failed: network, engine process, git worktree, missing tools
	backWork   = "work"   // checks or the dev step failed on the work itself
)

// envWords in a send-back note mark a failure of the environment, not of the work.
var envWords = regexp.MustCompile(`EAI_AGAIN|ECONNRESET|ETIMEDOUT|Can't reach the API|(?:codex|claude|gemini|opencode|git(?: [a-z-]+)?): exit status|: not found|not a git repository|准备工作区失败|"stop_reason"`)

func backCause(note string) string {
	switch {
	case strings.Contains(note, "不算打回"), strings.HasPrefix(note, "你决定再给"):
		return backSkip
	case strings.HasPrefix(note, "被你打回"), strings.HasPrefix(note, "他看了设计"), strings.HasPrefix(note, "他看了原型"):
		return backPerson
	case envWords.MatchString(note):
		return backEnv
	}
	return backWork
}

// fixWords in a title mark a task that repairs or restores what an earlier one did.
var fixWords = regexp.MustCompile(`修复|修正|补回|还原|恢复|回退|回滚|又|仍|还是|再次|重做|返工|错乱|改乱|不对`)

// Retro builds the digest for [since, until) (milliseconds).
func (s *Store) Retro(projectID string, since, until int64) (*RetroDigest, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := projectTx(tx, projectID); err != nil {
		return nil, err
	}
	d := &RetroDigest{ProjectID: projectID, Since: since, Until: until, Issues: []RetroIssue{}}
	tasks, order, err := retroTasks(tx, projectID, since, until)
	if err != nil {
		return nil, err
	}
	if err := retroBacks(tx, projectID, since, until, tasks); err != nil {
		return nil, err
	}
	if err := retroCosts(tx, projectID, since, until, tasks, &d.Totals); err != nil {
		return nil, err
	}
	if d.Spend, err = retroSpend(tx, projectID, since, until); err != nil {
		return nil, err
	}
	if d.RegressionTests, err = retroRegressionTests(tx, projectID, since, until); err != nil {
		return nil, err
	}
	feedback, err := retroPrototypeFeedback(tx, projectID, since, until)
	if err != nil {
		return nil, err
	}
	if err := retroRejectionNotes(tx, projectID, since, until, feedback); err != nil {
		return nil, err
	}
	if d.RejectKinds, err = rejectionCounts(tx, projectID, since, until); err != nil {
		return nil, err
	}
	if len(d.RejectKinds) == 0 {
		d.RejectKinds = nil
	}
	for _, id := range order {
		t := tasks[id]
		d.Totals.Tasks++
		if t.state == "done" {
			d.Totals.Done++
			if t.reworkTotal == 0 && t.conflictCount == 0 && t.backs == 0 {
				d.Clean = append(d.Clean, id)
			}
		}
		d.Totals.Reworks += t.backs
		d.Totals.ByPerson += t.personBacks
		d.Totals.EnvBacks += t.envBacks
		d.Totals.Conflicts += t.conflictCount
	}

	d.Issues = append(d.Issues, retroConflicts(tasks, order)...)
	d.Issues = append(d.Issues, retroHotspots(tasks, order, feedback)...)
	d.Issues = append(d.Issues, retroReworkHeavy(tasks, order, feedback)...)
	passed, err := retroPassedRejected(tx, projectID, since, until, tasks, feedback)
	if err != nil {
		return nil, err
	}
	d.Issues = append(d.Issues, passed...)
	misses, err := retroPMMisses(tx, projectID, since, until)
	if err != nil {
		return nil, err
	}
	d.Issues = append(d.Issues, misses...)
	checks, err := retroCheckRepeats(tx, projectID, since, until, tasks)
	if err != nil {
		return nil, err
	}
	d.Issues = append(d.Issues, checks...)
	d.Issues = append(d.Issues, retroCrossPlatform(tasks, order)...)
	d.Issues = append(d.Issues, retroEnvFailures(tasks, order)...)
	if d.Anomalies, err = retroAnomalies(tx, projectID, since, until); err != nil {
		return nil, err
	}
	if len(d.Clean) > retroListCap*2 {
		d.Clean = d.Clean[:retroListCap*2]
	}
	return d, nil
}

// retroTasks are the tasks with a run or a send-back in the period, in id order of first activity.
func retroTasks(tx *sql.Tx, projectID string, since, until int64) (map[string]*retroTask, []string, error) {
	rows, err := tx.Query(`SELECT t.id, t.kind, t.title, t.state, t.labels, t.changed_files, t.conflict_files,
			t.rework_count, t.conflict_count, a.first
		FROM tasks t JOIN (
			SELECT task_id, MIN(at) first FROM (
				SELECT task_id, CASE WHEN created>0 THEN created ELSE started END at FROM runs
				UNION ALL
				SELECT json_extract(body,'$.taskId'), at FROM messages
				WHERE conversation_id=? AND kind='dispatch' AND json_extract(body,'$.rework')=1
			) WHERE at>=? AND at<? GROUP BY task_id
		) a ON a.task_id=t.id
		WHERE t.project_id=? AND t.kind<>'parent'
		ORDER BY a.first, t.id`, "group:"+projectID, since, until, projectID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	tasks := map[string]*retroTask{}
	var order []string
	for rows.Next() {
		t := &retroTask{}
		var labels, changed, conflicts string
		if err := rows.Scan(&t.id, &t.kind, &t.title, &t.state, &labels, &changed, &conflicts, &t.reworkTotal, &t.conflictCount, &t.first); err != nil {
			return nil, nil, err
		}
		json.Unmarshal([]byte(labels), &t.labels)
		json.Unmarshal([]byte(changed), &t.changed)
		json.Unmarshal([]byte(conflicts), &t.conflicts)
		tasks[t.id] = t
		order = append(order, t.id)
	}
	return tasks, order, rows.Err()
}

// retroBacks counts the send-backs in the period from the dispatch lines the flow writes for each one
// (the task's own counter can be reset when the person grants more attempts).
func retroBacks(tx *sql.Tx, projectID string, since, until int64, tasks map[string]*retroTask) error {
	rows, err := tx.Query(`SELECT json_extract(body,'$.taskId'), COALESCE(json_extract(body,'$.note'),''), at FROM messages
		WHERE conversation_id=? AND kind='dispatch' AND json_extract(body,'$.rework')=1 AND at>=? AND at<? ORDER BY at`,
		"group:"+projectID, since, until)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, note string
		var at int64
		if err := rows.Scan(&id, &note, &at); err != nil {
			return err
		}
		t := tasks[id]
		if t == nil {
			continue
		}
		cause := backCause(note)
		if cause == backSkip {
			continue
		}
		t.backs++
		switch cause {
		case backPerson:
			t.personBacks++
		case backEnv:
			t.envBacks++
			if len(t.envNotes) < 3 {
				t.envNotes = append(t.envNotes, retroTrim(note, 120))
			}
			continue // the work was not judged: no rework cost starts here, and the note is told apart
		}
		if t.firstBack == 0 {
			t.firstBack = at
		}
		if note != "" && len(t.notes) < 5 {
			t.notes = append(t.notes, note)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// A send-back from the "merge unverified changes" card updates that card instead of writing a rework
	// line, so it was not counted at all: exactly the send-backs where the checks proved least.
	cards, err := tx.Query(`SELECT json_extract(body,'$.taskId'), json_extract(body,'$.unverifiedMerge.returnedAt') FROM messages
		WHERE conversation_id IN (?,?) AND kind='result' AND json_extract(body,'$.unverifiedMerge.state')='returned'
		AND json_extract(body,'$.unverifiedMerge.returnedAt')>=? AND json_extract(body,'$.unverifiedMerge.returnedAt')<?`,
		"group:"+projectID, "pm:"+projectID, since, until)
	if err != nil {
		return err
	}
	defer cards.Close()
	for cards.Next() {
		var id string
		var at int64
		if err := cards.Scan(&id, &at); err != nil {
			return err
		}
		if t := tasks[id]; t != nil {
			t.backs++
			t.personBacks++
			if t.firstBack == 0 || at < t.firstBack {
				t.firstBack = at
			}
		}
	}
	return cards.Err()
}

// retroCosts adds each task's run cost in the period, and the part spent after its first send-back.
// retroSpend splits the period's model spend by purpose: work (dev, design and plan runs), verify
// (verification, merge sync), fix (failure investigation, conflict repair) and pm (PM's own calls), the
// last two being coordination rather than the work itself. Grok Bot's users found a third of their turns
// went to bots waking each other; this is the number that would show cadora drifting that way.
func retroSpend(tx *sql.Tx, projectID string, since, until int64) (map[string]RetroSpend, error) {
	rows, err := tx.Query(`SELECT CASE
			WHEN u.kind='pm' THEN 'pm'
			WHEN r.kind IN ('dev','design','plan') THEN 'work'
			WHEN r.kind IN ('verify','integrate','sync') THEN 'verify'
			WHEN r.kind IN ('investigate','resolve') THEN 'fix'
			ELSE 'other' END, SUM(u.cost), SUM(u.tokens_in+u.tokens_out)
		FROM usage_ledger u LEFT JOIN runs r ON r.id=u.run_id
		WHERE u.project_id=? AND u.at>=? AND u.at<? GROUP BY 1`, projectID, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]RetroSpend{}
	for rows.Next() {
		var k string
		var sp RetroSpend
		if err := rows.Scan(&k, &sp.Cost, &sp.Tokens); err != nil {
			return nil, err
		}
		out[k] = sp
	}
	if len(out) == 0 {
		out = nil
	}
	return out, rows.Err()
}

// retroRegressionTests counts the kept criteria, on tasks done in the period, that passed on a check:
// for a kept criterion that is its regression test, run before and after the change.
func retroRegressionTests(tx *sql.Tx, projectID string, since, until int64) (int, error) {
	var n int
	err := tx.QueryRow(`SELECT COUNT(*) FROM tasks t, json_each(t.criteria) c
		WHERE t.project_id=? AND t.state='done' AND t.updated>=? AND t.updated<?
		AND json_extract(c.value,'$.keep')=1 AND json_extract(c.value,'$.status')='pass' AND json_extract(c.value,'$.proof')='check'`,
		projectID, since, until).Scan(&n)
	return n, err
}

func retroCosts(tx *sql.Tx, projectID string, since, until int64, tasks map[string]*retroTask, totals *RetroTotals) error {
	rows, err := tx.Query(`WITH billed AS (
			SELECT run_id, SUM(cost) cost FROM usage_ledger WHERE project_id=? AND kind='run' GROUP BY run_id
		)
		SELECT r.task_id, CASE WHEN r.created>0 THEN r.created ELSE r.started END, r.ended, COALESCE(u.cost, r.cost)
		FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN billed u ON u.run_id=r.id
		WHERE t.project_id=? AND r.started>0
			AND (CASE WHEN r.created>0 THEN r.created ELSE r.started END)>=? AND (CASE WHEN r.created>0 THEN r.created ELSE r.started END)<?`,
		projectID, projectID, since, until)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var at, ended int64
		var cost sql.NullFloat64
		if err := rows.Scan(&id, &at, &ended, &cost); err != nil {
			return err
		}
		t := tasks[id]
		if t == nil {
			continue
		}
		if ended > t.lastEnd {
			t.lastEnd = ended
		}
		if !cost.Valid {
			totals.CostUnknown++
			continue
		}
		t.cost += cost.Float64
		totals.Cost += cost.Float64
		if t.firstBack > 0 && at >= t.firstBack {
			t.reworkCost += cost.Float64
			totals.ReworkCost += cost.Float64
		}
	}
	return rows.Err()
}

// retroPrototypeFeedback is what the person said when sending a prototype back in the period, by task.
func retroPrototypeFeedback(tx *sql.Tx, projectID string, since, until int64) (map[string][]string, error) {
	rows, err := tx.Query(`SELECT p.task_id, p.feedback FROM prototypes p JOIN tasks t ON t.id=p.task_id
		WHERE t.project_id=? AND p.state='rejected' AND p.feedback<>'' AND p.created>=? AND p.created<? ORDER BY p.created`,
		projectID, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]string{}
	for rows.Next() {
		var id, fb string
		if err := rows.Scan(&id, &fb); err != nil {
			return nil, err
		}
		if strings.HasPrefix(fb, rejectPreamble) || strings.HasPrefix(fb, rejectPreamblePM) {
			continue // sent back with notes: retroRejectionNotes quotes the notes themselves
		}
		out[id] = append(out[id], retroTrim(fb, 160))
	}
	return out, rows.Err()
}

// retroRejectionNotes adds his rejection notes of the period to feedback, one entry per rejection (so a
// rejection still counts once), each note as 【kind】text.
func retroRejectionNotes(tx *sql.Tx, projectID string, since, until int64, feedback map[string][]string) error {
	rows, err := tx.Query(`SELECT task_id, batch, category, text FROM rejection_notes
		WHERE project_id=? AND created>=? AND created<? AND by<>? ORDER BY created, batch, pos`, projectID, since, until, RejectByPM)
	if err != nil {
		return err
	}
	defer rows.Close()
	type key struct {
		task  string
		batch int64
	}
	var order []key
	parts := map[key][]string{}
	for rows.Next() {
		var k key
		var cat, text string
		if err := rows.Scan(&k.task, &k.batch, &cat, &text); err != nil {
			return err
		}
		if _, ok := parts[k]; !ok {
			order = append(order, k)
		}
		parts[k] = append(parts[k], "【"+RejectCategoryNames[cat]+"】"+text)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, k := range order {
		feedback[k.task] = append(feedback[k.task], retroTrim(strings.Join(parts[k], "；"), 240))
	}
	return nil
}

// retroConflicts: a task that conflicted RetroConflictRepeat+ times is a process problem; files that two or
// more tasks of the period conflicted on point at how the work was arranged.
func retroConflicts(tasks map[string]*retroTask, order []string) []RetroIssue {
	var out []RetroIssue
	byFile := map[string][]string{}
	for _, id := range order {
		t := tasks[id]
		if t.conflictCount >= RetroConflictRepeat {
			out = append(out, RetroIssue{Kind: RetroConflictProcess, Subject: id, Tasks: []string{id}, Cost: t.cost,
				Detail: t.title + "：合并冲突 " + itoa(t.conflictCount) + " 次" + conflictFiles(t.conflicts)})
		}
		for _, f := range t.conflicts {
			byFile[f] = append(byFile[f], id)
		}
	}
	for _, g := range groupFiles(byFile, 2) {
		out = append(out, RetroIssue{Kind: RetroConflictPlan, Subject: strings.Join(capList(g.files, 3), "、"), Tasks: g.tasks,
			Cost:   sumCost(tasks, g.tasks),
			Detail: itoa(len(g.tasks)) + " 个任务在同一批文件上合并冲突，可能应该串行，或拆分方式不对"})
	}
	return capKind(out)
}

// troubled: the task fixes or restores earlier work, or the person sent it back (a merge card or a prototype).
func (t *retroTask) troubled(feedback map[string][]string) bool {
	return fixWords.MatchString(t.title) || t.personBacks > 0 || len(feedback[t.id]) > 0
}

// retroHotspots: one target reopened again and again. A file is hot when at least two tasks of the period
// on it were troubled and they are at least half of the tasks that changed it, so a shared file every
// feature touches (types, mock data, the store) is not hot because some of those features had trouble.
// Files are grouped by their troubled tasks; the issue lists every task that changed them.
func retroHotspots(tasks map[string]*retroTask, order []string, feedback map[string][]string) []RetroIssue {
	all := map[string][]string{}
	hot := map[string][]string{}
	for _, id := range order {
		t := tasks[id]
		for _, f := range t.changed {
			all[f] = append(all[f], id)
			if t.troubled(feedback) {
				hot[f] = append(hot[f], id)
			}
		}
	}
	for f, ts := range hot {
		if len(all[f]) < RetroHotspotTasks || len(ts)*2 < len(all[f]) {
			delete(hot, f)
		}
	}
	var out []RetroIssue
	for _, g := range groupFiles(hot, 2) {
		var ids []string
		for _, id := range order {
			for _, f := range g.files {
				if slices.Contains(tasks[id].changed, f) {
					ids = append(ids, id)
					break
				}
			}
		}
		var fixes, backs, person int
		var fb []string
		titles := make([]string, 0, len(ids))
		for _, id := range ids {
			t := tasks[id]
			if fixWords.MatchString(t.title) {
				fixes++
			}
			if t.personBacks > 0 || len(feedback[id]) > 0 {
				person++
			}
			backs += t.workBacks()
			fb = append(fb, feedback[id]...)
			titles = append(titles, id+" "+t.title)
		}
		out = append(out, RetroIssue{Kind: RetroHotspot, Subject: strings.Join(capList(g.files, 3), "、"), Files: g.files, Tasks: ids,
			Reworks: backs, Cost: sumCost(tasks, ids), Feedback: capList(fb, 6),
			Detail: itoa(len(ids)) + " 个任务改了同一处，其中 " + itoa(fixes) + " 个是修复或补回、" + itoa(person) + " 个被你打回过，共打回 " + itoa(backs) + " 次：" + strings.Join(capList(titles, 8), "；")})
	}
	return capKind(out)
}

// retroReworkHeavy: one task sent back RetroReworkHot+ times in the period.
func retroReworkHeavy(tasks map[string]*retroTask, order []string, feedback map[string][]string) []RetroIssue {
	var out []RetroIssue
	for _, id := range order {
		t := tasks[id]
		n := t.workBacks()
		if n < RetroReworkHot {
			continue
		}
		env := ""
		if t.envBacks > 0 {
			env = "，另有 " + itoa(t.envBacks) + " 次是环境故障，不算在内"
		}
		out = append(out, RetroIssue{Kind: RetroReworkHeavy, Subject: id, Tasks: []string{id}, Reworks: n, Cost: t.cost,
			Feedback: capList(feedback[id], 6),
			Detail:   t.title + "：打回 " + itoa(n) + " 次（你打回 " + itoa(t.personBacks) + " 次" + env + "）；" + strings.Join(t.notes, "；")})
	}
	return capKind(out)
}

// retroPassedRejected: the person sent back work whose checks had all passed (a merge card), or a prototype
// (no machine checks look at design), so the checks could not see what was wrong.
func retroPassedRejected(tx *sql.Tx, projectID string, since, until int64, tasks map[string]*retroTask, feedback map[string][]string) ([]RetroIssue, error) {
	var out []RetroIssue
	for id, t := range tasks {
		if t.personBacks == 0 && len(feedback[id]) == 0 {
			continue
		}
		var failed int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM check_results c JOIN runs r ON r.id=c.run_id
			WHERE r.task_id=? AND c.status='fail' AND r.started>=? AND r.started<?`, id, since, until).Scan(&failed); err != nil {
			return nil, err
		}
		if failed > 0 {
			continue
		}
		n := max(t.personBacks, len(feedback[id])) // a prototype send-back is both a feedback row and a dispatch line
		out = append(out, RetroIssue{Kind: RetroPassedRejected, Subject: id, Tasks: []string{id}, Reworks: n, Cost: t.cost,
			Feedback: capList(feedback[id], 6),
			Detail:   t.title + "：机器检查没有拦下，你打回 " + itoa(n) + " 次（需求理解偏差，或视觉、动效类要求自动检查看不到）"})
	}
	sortIssues(out)
	return capKind(out), nil
}

// retroPMMisses: PM reviewed a prototype and said to pass it, then the person sent it back; or the person
// answered one of PM's decision cards with another option than the one PM recommended.
func retroPMMisses(tx *sql.Tx, projectID string, since, until int64) ([]RetroIssue, error) {
	var out []RetroIssue
	rows, err := tx.Query(`SELECT p.task_id, p.version, p.state, p.feedback, COALESCE((
			SELECT json_extract(m.body,'$.text') FROM messages m
			WHERE m.author='pm' AND m.kind='text' AND json_extract(m.body,'$.taskId')=p.task_id AND m.at>=p.created
			ORDER BY m.at LIMIT 1),'')
		FROM prototypes p JOIN tasks t ON t.id=p.task_id
		WHERE t.project_id=? AND p.state IN ('rejected','approved') AND p.created>=? AND p.created<? ORDER BY p.created`,
		projectID, since, until)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, state, fb, said string
		var version int
		if err := rows.Scan(&id, &version, &state, &fb, &said); err != nil {
			rows.Close()
			return nil, err
		}
		if pmVerdict(said) == "pass" && state == "rejected" {
			out = append(out, RetroIssue{Kind: RetroPMMiss, Subject: id, Tasks: []string{id}, Feedback: capList([]string{retroTrim(fb, 160)}, 1),
				Detail: "第 " + itoa(version) + " 版原型 PM 建议通过，你打回了。PM 当时说：" + retroTrim(firstLineOf(said), 120)})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	drows, err := tx.Query(`SELECT id, task_id, question, recommendation, choice FROM decisions
		WHERE project_id=? AND state='answered' AND recommendation<>'' AND choice NOT IN ('','superseded')
			AND choice<>recommendation AND created>=? AND created<? ORDER BY created`, projectID, since, until)
	if err != nil {
		return nil, err
	}
	defer drows.Close()
	for drows.Next() {
		var id, task, q, rec, choice string
		if err := drows.Scan(&id, &task, &q, &rec, &choice); err != nil {
			return nil, err
		}
		var ts []string
		if task != "" {
			ts = []string{task}
		}
		out = append(out, RetroIssue{Kind: RetroPMMiss, Subject: id, Tasks: ts,
			Detail: "决策「" + retroTrim(q, 80) + "」PM 推荐 " + rec + "，你选了 " + choice})
	}
	return capKind(out), drows.Err()
}

// PM's verdict words on a prototype. A "back" phrase wins over 通过 in the same clause: 「建议先别点通过」
// 「补一版再通过」 say not yet.
var (
	pmBackWords = regexp.MustCompile(`打回|退回|不建议|先别|别点|不要通过|先不要|不能通过|还不能|再通过|补一版|改一版|再出一版|小改|重做`)
	pmPassWords = regexp.MustCompile(`(?:^|[^已])通过|可以合并`)
)

// pmVerdict reads PM's first sentence of a prototype review: "pass", "back" or "" when it says neither.
// The first clause with a verdict decides, so 「建议小改一版：……已通过的卡……」 is back.
func pmVerdict(text string) string {
	first := firstLineOf(text)
	if i := strings.IndexAny(first, "。！"); i > 0 {
		first = first[:i]
	}
	for _, c := range strings.FieldsFunc(first, func(r rune) bool { return strings.ContainsRune("，,：:；;", r) }) {
		switch {
		case pmBackWords.MatchString(c):
			return "back"
		case pmPassWords.MatchString(c):
			return "pass"
		}
	}
	return ""
}

// retroCheckRepeats: one check failed on two or more tasks in the period.
func retroCheckRepeats(tx *sql.Tx, projectID string, since, until int64, tasks map[string]*retroTask) ([]RetroIssue, error) {
	rows, err := tx.Query(`SELECT c.check_id, r.task_id, COUNT(*), MAX(c.summary) FROM check_results c
		JOIN runs r ON r.id=c.run_id JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND c.status='fail' AND r.started>=? AND r.started<?
		GROUP BY c.check_id, r.task_id ORDER BY c.check_id, r.task_id`, projectID, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type agg struct {
		tasks   []string
		fails   int
		summary string
	}
	byCheck := map[string]*agg{}
	var ids []string
	for rows.Next() {
		var check, task, summary string
		var n int
		if err := rows.Scan(&check, &task, &n, &summary); err != nil {
			return nil, err
		}
		a := byCheck[check]
		if a == nil {
			a = &agg{}
			byCheck[check] = a
			ids = append(ids, check)
		}
		a.tasks = append(a.tasks, task)
		a.fails += n
		if a.summary == "" {
			a.summary = summary
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []RetroIssue
	for _, check := range ids {
		a := byCheck[check]
		if len(a.tasks) < 2 {
			continue
		}
		out = append(out, RetroIssue{Kind: RetroCheckRepeat, Subject: check, Tasks: a.tasks, Cost: sumCost(tasks, a.tasks),
			Detail: "检查 " + check + " 在 " + itoa(len(a.tasks)) + " 个任务上失败 " + itoa(a.fails) + " 次，例：" + retroTrim(a.summary, 120)})
	}
	return capKind(out), nil
}

// retroCrossPlatform: a task labelled for one device changed a file both devices share, and within
// RetroRegressionMs a later task labelled for the other device changed the same file.
func retroCrossPlatform(tasks map[string]*retroTask, order []string) []RetroIssue {
	var out []RetroIssue
	seen := map[string]bool{}
	fixed := map[string]bool{} // task+file already found as the other device's fix: not a new cause there
	for i, id := range order {
		a := tasks[id]
		pa := labelPlatform(a.labels)
		if pa != pc && pa != mobile {
			continue
		}
		for _, f := range a.changed {
			if areaPlatform(f) != both || fixed[id+"|"+f] {
				continue
			}
			for _, later := range order[i+1:] {
				b := tasks[later]
				pb := labelPlatform(b.labels)
				if pb == 0 || pb&pa != 0 || !slices.Contains(b.changed, f) || seen[id+later] {
					continue
				}
				if b.first > max(a.lastEnd, a.first)+RetroRegressionMs {
					continue
				}
				seen[id+later] = true
				fixed[later+"|"+f] = true
				out = append(out, RetroIssue{Kind: RetroCrossPlatform, Subject: f, Tasks: []string{id, later}, Cost: b.cost,
					Detail: id + "「" + a.title + "」只标了" + platformName(pa) + "，改了两端共用的 " + f + "；随后 " + later + "「" + b.title + "」在" + platformName(pb) + "端改同一文件"})
			}
		}
	}
	return capKind(out)
}

func platformName(p platform) string {
	if p == pc {
		return " PC "
	}
	return "手机"
}

// retroAnomalies counts patrol findings first seen in the period, by kind.
func retroAnomalies(tx *sql.Tx, projectID string, since, until int64) (map[string]int, error) {
	rows, err := tx.Query(`SELECT kind, COUNT(*) FROM patrol_anomalies WHERE project_id=? AND first_seen>=? AND first_seen<? GROUP BY kind`,
		projectID, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var k string
		var n int
		if err := rows.Scan(&k, &n); err != nil {
			return nil, err
		}
		out[k] = n
	}
	if len(out) == 0 {
		return nil, rows.Err()
	}
	return out, rows.Err()
}

type fileGroup struct {
	files, tasks []string
}

// groupFiles keeps the files touched by at least min tasks and merges files with the same set of tasks.
func groupFiles(byFile map[string][]string, min int) []fileGroup {
	byKey := map[string]*fileGroup{}
	var keys []string
	files := make([]string, 0, len(byFile))
	for f := range byFile {
		files = append(files, f)
	}
	sort.Strings(files)
	for _, f := range files {
		ts := slices.Compact(slices.Sorted(slices.Values(byFile[f])))
		if len(ts) < min {
			continue
		}
		k := strings.Join(ts, ",")
		g := byKey[k]
		if g == nil {
			g = &fileGroup{tasks: ts}
			byKey[k] = g
			keys = append(keys, k)
		}
		g.files = append(g.files, f)
	}
	// A smaller set inside a larger one says the same thing: keep the larger.
	var out []fileGroup
	for _, k := range keys {
		g := byKey[k]
		covered := false
		for _, k2 := range keys {
			if o := byKey[k2]; k2 != k && len(o.tasks) > len(g.tasks) && subset(g.tasks, o.tasks) {
				covered = true
				break
			}
		}
		if !covered {
			out = append(out, *g)
		}
	}
	return out
}

func subset(a, b []string) bool {
	for _, x := range a {
		if !slices.Contains(b, x) {
			return false
		}
	}
	return true
}

func sumCost(tasks map[string]*retroTask, ids []string) float64 {
	var c float64
	for _, id := range ids {
		if t := tasks[id]; t != nil {
			c += t.cost
		}
	}
	return c
}

func sortIssues(out []RetroIssue) {
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Cost != out[j].Cost {
			return out[i].Cost > out[j].Cost
		}
		return out[i].Reworks > out[j].Reworks
	})
}

// capKind sorts one kind's issues by cost and keeps the first retroListCap.
func capKind(out []RetroIssue) []RetroIssue {
	sortIssues(out)
	if len(out) > retroListCap {
		out = out[:retroListCap]
	}
	return out
}

func capList(xs []string, n int) []string {
	if len(xs) > n {
		return append(slices.Clone(xs[:n]), "…")
	}
	return xs
}

func itoa(n int) string { return strconv.Itoa(n) }

// conflictFiles names the conflicting files for a detail line; nothing when none were recorded.
func conflictFiles(files []string) string {
	if len(files) == 0 {
		return ""
	}
	return "，冲突文件 " + strings.Join(capList(files, 5), "、")
}

// retroEnvFailures: tasks sent back twice or more because the environment failed (network, engine process,
// worktree, missing tools). Retrying does not help these; the space or the engine needs fixing.
func retroEnvFailures(tasks map[string]*retroTask, order []string) []RetroIssue {
	var out []RetroIssue
	for _, id := range order {
		t := tasks[id]
		if t.envBacks < 2 {
			continue
		}
		out = append(out, RetroIssue{Kind: RetroEnvFailure, Subject: id, Tasks: []string{id}, Reworks: t.envBacks, Cost: t.cost,
			Detail: t.title + "：环境故障打回 " + itoa(t.envBacks) + " 次，不是任务本身的问题；" + strings.Join(t.envNotes, "；")})
	}
	return capKind(out)
}

func retroTrim(s string, n int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}
