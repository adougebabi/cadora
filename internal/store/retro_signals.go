package store

import (
	"database/sql"
	"fmt"
	"time"
)

// System signals (docs/cadora-direction.md B5): every day code compares the last seven days with the seven
// before, from the same data as the retrospective. When something got clearly worse, PM writes one short
// analysis with one concrete change and asks the person (a PM card: their "yes" goes back to PM, who then
// acts with its full tools). The weekly retrospective looks back at the proposals: did the number improve?
// At most one signal per project per day, each signal once per week: the model is used rarely.

const (
	RetroSignalRun   = "signal"
	RetroSignalGap   = 24 * time.Hour      // at most one signal per project per day
	RetroSignalSpan  = 7 * 24 * time.Hour  // compared: [now-span, now) against the span before
	RetroProposalAge = 28 * 24 * time.Hour // proposals the weekly retrospective looks back at
)

// RetroSignal is one number that got worse. Higher is worse for every signal.
type RetroSignal struct {
	Key    string  `json:"key"`
	Title  string  `json:"title"`
	Now    float64 `json:"now"`
	Before float64 `json:"before"`
	Unit   string  `json:"unit"` // "%" or "次"
	Detail string  `json:"detail"`
}

// RetroProposal is an earlier signal, what the person chose, and the number now.
type RetroProposal struct {
	Signal   RetroSignal `json:"signal"`
	At       int64       `json:"at"`
	Choice   string      `json:"choice"` // the option id, "" when not answered
	ValueNow float64     `json:"valueNow"`
	Decided  bool        `json:"decided"`
}

// signalInput is what the signals are computed from: a period's digest and its environment retries.
type signalInput struct {
	d          *RetroDigest
	envRetries int
}

func kindCount(d *RetroDigest, kind string) int {
	n := 0
	for _, i := range d.Issues {
		if i.Kind == kind {
			n++
		}
	}
	return n
}

func discoveryRate(d *RetroDigest) float64 {
	if d.Totals.Done+d.Totals.ByPerson == 0 {
		return 0
	}
	return float64(d.Totals.ByPerson) / float64(d.Totals.Done+d.Totals.ByPerson) * 100
}

func reworkShare(d *RetroDigest) float64 {
	if d.Totals.Cost <= 0 {
		return 0
	}
	return d.Totals.ReworkCost / d.Totals.Cost * 100
}

// coordinationShare is the percentage of the period's spend that went to coordination (PM calls, failure
// investigation, conflict repair) rather than doing and checking the work.
func coordinationShare(d *RetroDigest) float64 {
	var all, coord float64
	for k, sp := range d.Spend {
		all += sp.Cost
		if k == "pm" || k == "fix" {
			coord += sp.Cost
		}
	}
	if all <= 0 {
		return 0
	}
	return coord / all * 100
}

func spendTotal(d *RetroDigest) float64 {
	var all float64
	for _, sp := range d.Spend {
		all += sp.Cost
	}
	return all
}

// signalValue is a signal's number in a period (for looking back at proposals).
func signalValue(key string, in signalInput) float64 {
	d := in.d
	switch key {
	case "human_discovery":
		return discoveryRate(d)
	case "env_failures":
		return float64(in.envRetries)
	case "idle_queue":
		return float64(d.Anomalies[AnomalyIdleQueue])
	case "stuck":
		return float64(d.Anomalies[AnomalyStalled] + d.Anomalies[AnomalyRetryExceeded])
	case "rework_cost":
		return reworkShare(d)
	case "coordination_cost":
		return coordinationShare(d)
	case "pm_miss":
		return float64(kindCount(d, RetroPMMiss))
	case "passed_rejected":
		return float64(kindCount(d, RetroPassedRejected))
	}
	if len(key) > 6 && key[:6] == "check:" {
		for _, i := range d.Issues {
			if i.Kind == RetroCheckRepeat && i.Subject == key[6:] {
				return float64(len(i.Tasks))
			}
		}
	}
	return 0
}

// retroSignals lists what got clearly worse from before to now, most telling first.
func retroSignals(now, before signalInput) []RetroSignal {
	var out []RetroSignal
	add := func(key, title, unit, detail string, minNow, minRise float64) {
		a, b := signalValue(key, now), signalValue(key, before)
		if a >= minNow && a-b >= minRise {
			out = append(out, RetroSignal{Key: key, Title: title, Now: a, Before: b, Unit: unit, Detail: detail})
		}
	}
	if now.d.Totals.Tasks >= 5 {
		add("human_discovery", "人工发现率上升", "%", "你打回 ÷（完成 + 你打回）：问题更多要靠你来发现，说明验证漏了东西", 20, 10)
	}
	add("passed_rejected", "机器检查都过了，你还是打回", "次", "机器检查没拦下、你打回的任务数", 3, 1)
	add("env_failures", "环境故障变多", "次", "因为环境问题（缺命令、缺浏览器、磁盘、工作区）重试的运行数", 3, 1)
	add("idle_queue", "队列有活却没人跑", "次", "巡检发现项目没有任务在跑、队列里却有任务在等的次数", 3, 1)
	add("stuck", "任务卡住变多", "次", "巡检发现的卡住和超过重试上限的次数", 3, 1)
	if now.d.Totals.Cost >= 5 {
		add("rework_cost", "返工花费占比上升", "%", "第一次打回之后的运行花费占总花费的比例", 30, 10)
	}
	if spendTotal(now.d) >= 5 {
		add("coordination_cost", "协调花费占比上升", "%", "PM 自己的调用、失败调查和冲突修复占总花费的比例：越高说明越多的钱花在协调上，而不是干活和验收", 25, 10)
	}
	add("pm_miss", "PM 判断和你不一致变多", "次", "PM 建议通过的原型被你打回、或你没选 PM 推荐的选项", 2, 1)
	for _, i := range now.d.Issues {
		if i.Kind == RetroCheckRepeat && len(i.Tasks) >= 3 {
			add("check:"+i.Subject, "检查 "+i.Subject+" 反复失败", "个任务", i.Detail, 3, 1)
		}
	}
	return out
}

func (s *Store) envRetries(projectID string, since, until int64) int {
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND json_extract(nullif(r.result,''),'$.envFailure') IS NOT NULL AND r.created>=? AND r.created<?`,
		projectID, since, until).Scan(&n)
	return n
}

func (s *Store) signalInputs(projectID string, now time.Time) (signalInput, signalInput, error) {
	until := now.UnixMilli() + 1
	mid := now.Add(-RetroSignalSpan).UnixMilli()
	start := now.Add(-2 * RetroSignalSpan).UnixMilli()
	d, err := s.Retro(projectID, mid, until)
	if err != nil {
		return signalInput{}, signalInput{}, err
	}
	p, err := s.Retro(projectID, start, mid)
	if err != nil {
		return signalInput{}, signalInput{}, err
	}
	return signalInput{d, s.envRetries(projectID, mid, until)}, signalInput{p, s.envRetries(projectID, start, mid)}, nil
}

// dueSignal claims the first signal not yet raised this week, at most one per project per day.
func (s *Store) dueSignal(projectID string, now time.Time) (*RetroJob, error) {
	var last sql.NullInt64
	if err := s.db.QueryRow("SELECT MAX(created) FROM retro_runs WHERE project_id=? AND kind=?", projectID, RetroSignalRun).Scan(&last); err != nil {
		return nil, err
	}
	if last.Valid && now.UnixMilli()-last.Int64 < RetroSignalGap.Milliseconds() {
		return nil, nil
	}
	cur, prev, err := s.signalInputs(projectID, now)
	if err != nil {
		return nil, err
	}
	week := weekStart(now).Format("2006-01-02")
	for _, sig := range retroSignals(cur, prev) {
		key := sig.Key + ":" + week
		var n int
		if err := s.db.QueryRow("SELECT COUNT(*) FROM retro_runs WHERE project_id=? AND kind=? AND key=?", projectID, RetroSignalRun, key).Scan(&n); err != nil {
			return nil, err
		}
		if n > 0 {
			continue
		}
		signal := sig
		id, ok, err := s.claimSignal(projectID, key, now, &signal)
		if err != nil || !ok {
			return nil, err
		}
		return &RetroJob{ID: id, ProjectID: projectID, Kind: RetroSignalRun, Key: key, Digest: cur.d, Previous: prev.d, Signal: &signal}, nil
	}
	return nil, nil
}

func (s *Store) claimSignal(projectID, key string, now time.Time, sig *RetroSignal) (int64, bool, error) {
	var id int64
	var ok bool
	err := s.write(nil, func(tx *sql.Tx) error {
		res, err := tx.Exec(`INSERT OR IGNORE INTO retro_runs(project_id,kind,key,since,until,subject,created) VALUES(?,?,?,?,?,?,?)`,
			projectID, RetroSignalRun, key, now.Add(-RetroSignalSpan).UnixMilli(), now.UnixMilli(), encodeJSON(sig), s.now())
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		id, err = res.LastInsertId()
		ok = err == nil
		return err
	})
	return id, ok, err
}

// SetRetroDecision links the card PM's proposal was asked with to its retrospective run.
func (s *Store) SetRetroDecision(runID int64, decisionID string) error {
	return s.write(nil, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE retro_runs SET decision_id=? WHERE id=?", decisionID, runID)
		return err
	})
}

// retroProposals are the signals raised in the last RetroProposalAge, with the person's choice and the
// number in the current period, for the weekly retrospective to judge whether the change helped.
func (s *Store) retroProposals(projectID string, now time.Time) ([]RetroProposal, error) {
	rows, err := s.db.Query(`SELECT r.subject, r.created, COALESCE(d.state,''), COALESCE(d.choice,'') FROM retro_runs r
		LEFT JOIN decisions d ON d.id=r.decision_id WHERE r.project_id=? AND r.kind=? AND r.created>=? ORDER BY r.created`,
		projectID, RetroSignalRun, now.Add(-RetroProposalAge).UnixMilli())
	if err != nil {
		return nil, err
	}
	var out []RetroProposal
	for rows.Next() {
		var p RetroProposal
		var subject, state string
		if err := rows.Scan(&subject, &p.At, &state, &p.Choice); err != nil {
			rows.Close()
			return nil, err
		}
		decodeJSON(subject, &p.Signal)
		p.Decided = state == "answered"
		out = append(out, p)
	}
	rows.Close()
	if len(out) == 0 {
		return nil, rows.Err()
	}
	cur, _, err := s.signalInputs(projectID, now)
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].ValueNow = signalValue(out[i].Signal.Key, cur)
	}
	return out, nil
}

func (sig RetroSignal) String() string {
	return fmt.Sprintf("%s：%.0f%s（再前 7 天 %.0f%s）", sig.Title, sig.Now, sig.Unit, sig.Before, sig.Unit)
}
