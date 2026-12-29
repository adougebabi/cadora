package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"cadora/internal/knowledge"
	"cadora/internal/model"
)

// Automatic retrospectives (docs/pm-retro-plan.md, step 2): code decides when one is due and claims it;
// PM writes it in one model call. A hotspot retrospective also holds back PM's work on that target until
// the person says to go on.

const (
	RetroWeekly     = "weekly"
	RetroHotspotRun = "hotspot"

	RetroWeekday     = time.Monday
	RetroHour        = 9                   // the weekly retrospective is due from Monday 09:00, server time
	RetroHotWindow   = 14 * 24 * time.Hour // hotspots are looked for in this many recent days
	RetroHotGap      = time.Hour           // at most one hotspot retrospective per project per hour
	RetroGateTTL     = 14 * 24 * time.Hour // an unanswered hold expires after this long
	RetroRuleHistory = 28 * 24 * time.Hour // rules approved this recently are checked in the weekly one

	RetroOptContinue = "continue"
	RetroOptStop     = "stop"
)

// RetroJob is one retrospective PM is to write now.
type RetroJob struct {
	ID        int64
	ProjectID string
	Kind      string
	Key       string
	Digest    *RetroDigest
	Issue     *RetroIssue  // hotspot: the finding it is about
	Previous  *RetroDigest // weekly: the week before, to compare with
	Rules     []RetroRule  // weekly: rules approved in the last RetroRuleHistory
	Signal    *RetroSignal // signal: the number that got worse
	// Proposals (weekly): signals raised in the last RetroProposalAge, what the person chose, the number now.
	Proposals []RetroProposal
	// Checkup (weekly): rules that never reach the bots they are for, are too big, or the code now does.
	Checkup     []RuleHealth
	CheckupRuns int // bot runs with a brief record in the window
}

// RetroRule is a rule the person approved, to check whether the trouble it was for came back.
type RetroRule struct {
	Path     string `json:"path"`
	Reason   string `json:"reason"`
	Approved int64  `json:"approved"`
}

// weekStart is the latest weekly due time (Monday RetroHour) at or before now.
func weekStart(now time.Time) time.Time {
	d := time.Date(now.Year(), now.Month(), now.Day(), RetroHour, 0, 0, 0, now.Location())
	for d.Weekday() != RetroWeekday || d.After(now) {
		d = d.AddDate(0, 0, -1)
	}
	return d
}

// DueRetros claims the retrospectives due now: each project's weekly one once its time has come, and at
// most one new hotspot per project. A claimed one is never offered again, so a failing model never makes
// PM repeat itself.
func (s *Store) DueRetros() ([]RetroJob, error) {
	projects, err := s.Projects()
	if err != nil {
		return nil, err
	}
	now := s.Now()
	var jobs []RetroJob
	for _, p := range projects {
		// Hotspots stop work that keeps failing, so they run at once; the weekly retrospective and the metric
		// patrol wait for the hours the person set (ProjectSettings.RetroWindows, e.g. off-peak pricing).
		scheduled := p.Settings.RetroAllowed(now)
		if scheduled {
			if j, err := s.dueWeekly(p.ID, now); err != nil {
				return jobs, err
			} else if j != nil {
				jobs = append(jobs, *j)
			}
		}
		if j, err := s.dueHotspot(p.ID, now); err != nil {
			return jobs, err
		} else if j != nil {
			jobs = append(jobs, *j)
		}
		if !scheduled {
			continue
		}
		if j, err := s.dueSignal(p.ID, now); err != nil {
			return jobs, err
		} else if j != nil {
			jobs = append(jobs, *j)
		}
	}
	return jobs, nil
}

func (s *Store) dueWeekly(projectID string, now time.Time) (*RetroJob, error) {
	if enabled, err := s.AutomationEnabled(projectID, model.AutomationRetroWeekly); err != nil || !enabled {
		return nil, err
	}
	start := weekStart(now)
	key := start.Format("2006-01-02")
	var n int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM retro_runs WHERE project_id=? AND kind=? AND key=?", projectID, RetroWeekly, key).Scan(&n); err != nil || n > 0 {
		return nil, err
	}
	until := start.UnixMilli()
	since := start.AddDate(0, 0, -7).UnixMilli()
	d, err := s.Retro(projectID, since, until)
	if err != nil {
		return nil, err
	}
	prev, err := s.Retro(projectID, start.AddDate(0, 0, -14).UnixMilli(), since)
	if err != nil {
		return nil, err
	}
	rules, err := s.approvedRules(projectID, start.Add(-RetroRuleHistory).UnixMilli(), until)
	if err != nil {
		return nil, err
	}
	id, ok, err := s.claimRetro(projectID, RetroWeekly, key, since, until, nil)
	if err != nil || !ok {
		return nil, err
	}
	proposals, err := s.retroProposals(projectID, start)
	if err != nil {
		return nil, err
	}
	checkup, runs, err := s.RuleCheckup(projectID, start.AddDate(0, 0, -14).UnixMilli(), until)
	if err != nil {
		return nil, err
	}
	return &RetroJob{ID: id, ProjectID: projectID, Kind: RetroWeekly, Key: key, Digest: d, Previous: prev, Rules: rules, Proposals: proposals,
		Checkup: checkup, CheckupRuns: runs}, nil
}

// retroHotKey fingerprints a hotspot finding. It grows a step when the trouble does (more tasks on the
// target, or three more send-backs), so trouble that goes on after the person said to continue is looked
// at again, while the same state is looked at once.
func retroHotKey(i RetroIssue) string {
	switch i.Kind {
	case RetroHotspot:
		return fmt.Sprintf("files:%s:%d", i.Subject, len(i.Tasks))
	case RetroReworkHeavy:
		return fmt.Sprintf("task:%s:%d", i.Subject, i.Reworks/RetroReworkHot)
	}
	return ""
}

func (s *Store) dueHotspot(projectID string, now time.Time) (*RetroJob, error) {
	var last sql.NullInt64
	if err := s.db.QueryRow("SELECT MAX(created) FROM retro_runs WHERE project_id=? AND kind=?", projectID, RetroHotspotRun).Scan(&last); err != nil {
		return nil, err
	}
	if last.Valid && now.UnixMilli()-last.Int64 < RetroHotGap.Milliseconds() {
		return nil, nil
	}
	since := now.Add(-RetroHotWindow).UnixMilli()
	d, err := s.Retro(projectID, since, now.UnixMilli()+1)
	if err != nil {
		return nil, err
	}
	for _, i := range d.Issues {
		key := retroHotKey(i)
		if key == "" {
			continue
		}
		var n int
		if err := s.db.QueryRow("SELECT COUNT(*) FROM retro_runs WHERE project_id=? AND kind=? AND key=?", projectID, RetroHotspotRun, key).Scan(&n); err != nil {
			return nil, err
		}
		if n > 0 {
			continue
		}
		issue := i
		id, ok, err := s.claimRetro(projectID, RetroHotspotRun, key, since, now.UnixMilli(), &issue)
		if err != nil || !ok {
			return nil, err
		}
		return &RetroJob{ID: id, ProjectID: projectID, Kind: RetroHotspotRun, Key: key, Digest: d, Issue: &issue}, nil
	}
	return nil, nil
}

// claimRetro records a retrospective as started; false when another pass claimed it first.
func (s *Store) claimRetro(projectID, kind, key string, since, until int64, issue *RetroIssue) (int64, bool, error) {
	var id int64
	var ok bool
	err := s.write(nil, func(tx *sql.Tx) error {
		files, tasks, subject := "[]", "[]", ""
		if issue != nil {
			subject = issue.Subject
			tasks = encodeJSON(issue.Tasks)
			if issue.Kind == RetroHotspot {
				files = encodeJSON(issue.Files)
			}
		}
		res, err := tx.Exec(`INSERT OR IGNORE INTO retro_runs(project_id,kind,key,since,until,subject,files,tasks,created)
			VALUES(?,?,?,?,?,?,?,?,?)`, projectID, kind, key, since, until, subject, files, tasks, s.now())
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil || n == 0 {
			return err
		}
		id, err = res.LastInsertId()
		ok = err == nil
		return err
	})
	return id, ok, err
}

// approvedRules are the rules (.cadora/rules/*.md) the person approved in [since, until). Proposals are
// stored with the full path; matching on "rules/%" found none, so the weekly retro never saw its rules.
func (s *Store) approvedRules(projectID string, since, until int64) ([]RetroRule, error) {
	rows, err := s.db.Query(`SELECT path, reason, reviewed FROM knowledge_proposals
		WHERE project_id=? AND state='approved' AND path LIKE ? AND reviewed>=? AND reviewed<? ORDER BY reviewed`,
		projectID, knowledge.RulesDir+"/%", since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RetroRule
	for rows.Next() {
		var r RetroRule
		if err := rows.Scan(&r.Path, &r.Reason, &r.Approved); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RetroQuiet tells the person in PM chat that the week had nothing recurring, without a model call.
func (s *Store) RetroQuiet(j *RetroJob) error {
	t := j.Digest.Totals
	text := fmt.Sprintf("上周没发现反复出问题的地方：经手 %d 个任务，%d 个已完成，其中 %d 个一次就过。", t.Tasks, t.Done, len(j.Digest.Clean))
	if t.Tasks == 0 {
		text = "上周没有任务在跑，这次就不复盘了。"
	}
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		return mirrorPM(tx, s.now(), j.ProjectID, chatLine{Text: text})
	})
}

// OpenRetroDecision asks the person, after PM's hotspot retrospective, whether to go on with the target.
// Until they answer "continue", PM may not create or retry work on it (RetroHold).
func (s *Store) OpenRetroDecision(j *RetroJob) (string, error) {
	var id string
	err := s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		d := &model.Decision{ProjectID: j.ProjectID, Kind: "retro", CreatedAt: s.now(), Recommendation: RetroOptContinue,
			Question: "「" + retroTrim(j.Issue.Subject, 40) + "」反复出问题，按我上面说的做法继续吗？",
			Options: []model.Option{
				{ID: RetroOptContinue, Label: "按新做法继续", Detail: "我按复盘里说的改法再派", Recommended: true},
				{ID: RetroOptStop, Label: "先别派了", Detail: "我自己处理，或者之后再说"},
			}}
		if err := insertDecision(tx, d, fmt.Sprintf("retro:%d", j.ID)); err != nil {
			return err
		}
		id = d.ID
		_, err := tx.Exec("UPDATE retro_runs SET decision_id=? WHERE id=?", id, j.ID)
		return err
	})
	return id, err
}

// decisionAboutKey is the card field naming the message a question refers to (「按我上面说的…」).
const decisionAboutKey = "aboutMessageId"

// LinkDecisionAbout records the message a decision card asks about, so the inbox can show that text with
// the question.
func (s *Store) LinkDecisionAbout(projectID, decisionID, messageID string) error {
	return s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		_, err := tx.Exec(`UPDATE messages SET body=json_set(body,'$.`+decisionAboutKey+`',?)
			WHERE conversation_id=? AND kind='decision' AND json_extract(body,'$.decisionId')=?`, messageID, "pm:"+projectID, decisionID)
		return err
	})
}

// RetroHold is a hotspot PM must not touch yet.
type RetroHold struct {
	Subject    string   `json:"subject"`
	Tasks      []string `json:"tasks"`
	DecisionID string   `json:"decisionId,omitempty"`
	Stopped    bool     `json:"stopped"` // the person chose "先别派了"
}

// RetroHoldFor returns the hold that covers new work in areas, or a retry of taskID; nil when none. A hold
// lasts from the hotspot retrospective until the person answers its card with "continue" (or RetroGateTTL).
func (s *Store) RetroHoldFor(projectID string, areas []string, taskID string) (*RetroHold, error) {
	rows, err := s.db.Query(`SELECT r.subject, r.files, r.tasks, r.decision_id, COALESCE(d.state,''), COALESCE(d.choice,'')
		FROM retro_runs r LEFT JOIN decisions d ON d.id=r.decision_id
		WHERE r.project_id=? AND r.kind=? AND r.created>=? ORDER BY r.created DESC`,
		projectID, RetroHotspotRun, s.now()-RetroGateTTL.Milliseconds())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var h RetroHold
		var files, tasks, state, choice string
		if err := rows.Scan(&h.Subject, &files, &tasks, &h.DecisionID, &state, &choice); err != nil {
			return nil, err
		}
		if state == "answered" && choice != RetroOptStop {
			continue
		}
		h.Stopped = choice == RetroOptStop
		var fs []string
		json.Unmarshal([]byte(files), &fs)
		json.Unmarshal([]byte(tasks), &h.Tasks)
		if (taskID != "" && slices.Contains(h.Tasks, taskID)) || overlapsAny(areas, fs) {
			return &h, nil
		}
	}
	return nil, rows.Err()
}

// overlapsAny: an area (a file or a directory) is one of the files, or contains one, or lies inside one.
func overlapsAny(areas, files []string) bool {
	for _, a := range areas {
		a = strings.Trim(strings.TrimPrefix(strings.TrimSpace(a), "./"), "/")
		if a == "" {
			continue
		}
		for _, f := range files {
			if f == a || strings.HasPrefix(f, a+"/") || strings.HasPrefix(a, f+"/") {
				return true
			}
		}
	}
	return false
}
