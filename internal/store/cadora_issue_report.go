package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"cadora/internal/model"
)

// An investigation may conclude that the cause is the cadora platform itself (model.Investigation.CadoraIssue).
// PM is told once per investigation run (report key "cadora_issue:<run>"): it judges the finding and files an
// issue, or skips it.

// CadoraRepo is the repository of cadora itself, where its public issues go.
const CadoraRepo = "adougebabi/cadora"

const (
	flagCadoraIssue   = "pm_cadora_issue:" // + the investigate run that found it
	cadoraIssueReport = "cadora_issue:"
)

// investigateCadoraRules is added to the brief of every project but cadora itself.
const investigateCadoraRules = `
## 原因在 cadora 平台本身时
cadora 是派你来调查的平台。查明原因在平台本身（派工、引擎权限、bot 提问、流程、界面等），而不是这个项目的代码或环境时，在 report.json 里多写一个字段：
"cadora_issue": {"kind": "bug（缺陷）或 improvement（缺少的能力）", "reason": "一句话依据：为什么是平台的问题"}
这时不要把改 cadora 的建议写进 proposals：这个项目的开发 bot 改不了 cadora。原因不在平台或者说不准时，不要写这个字段。
`

// cleanCadoraIssue drops an empty finding, and any finding on cadora's own project (its bots fix it there).
func cleanCadoraIssue(rep *model.Investigation, p *model.Project) {
	c := rep.CadoraIssue
	if c == nil {
		return
	}
	c.Kind, c.Reason = strings.TrimSpace(c.Kind), truncate(strings.TrimSpace(c.Reason), 300)
	if (c.Kind == "" && c.Reason == "") || IsCadoraProject(p, CadoraRepo) {
		rep.CadoraIssue = nil
		return
	}
	if c.Kind != "improvement" {
		c.Kind = "bug"
	}
}

// reportCadoraIssue flags the task for PM when its report blames cadora. A finding of an earlier run of the
// same investigation is replaced by this report.
func (f *flowTx) reportCadoraIssue(runID string, rep *model.Investigation) error {
	if err := removeCadoraIssueFlags(f.tx, f.t.ID, f.t.Flags); err != nil {
		return err
	}
	if rep.CadoraIssue == nil {
		return nil
	}
	return addFlags(f.tx, f.t.ID, flagCadoraIssue+runID)
}

func removeCadoraIssueFlags(tx *sql.Tx, taskID string, flags []string) error {
	for _, fl := range flags {
		if strings.HasPrefix(fl, flagCadoraIssue) {
			if err := removeFlag(tx, taskID, fl); err != nil {
				return err
			}
		}
	}
	return nil
}

// pendingCadoraIssueReports: finished investigations that blame cadora and that PM has not looked at.
func (s *Store) pendingCadoraIssueReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.reported, substr(f.value, length(?)+1) FROM tasks t, json_each(t.flags) f
		WHERE f.value LIKE ?||'%' AND t.kind='investigate' AND t.state='done' ORDER BY t.updated`, flagCadoraIssue, flagCadoraIssue)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Report
	for rows.Next() {
		var r Report
		var reported, run string
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &reported, &run); err != nil {
			return nil, err
		}
		r.Key = cadoraIssueReport + run
		if r.Key == reported {
			continue
		}
		r.Conversation = "pm:" + r.ProjectID
		out = append(out, r)
	}
	return out, rows.Err()
}

// InvestigationReport is the latest report an investigation handed back, nil when there is none.
func (s *Store) InvestigationReport(taskID string) (*model.Investigation, error) {
	var raw string
	err := s.db.QueryRow(`SELECT json_extract(body,'$.report') FROM messages
		WHERE kind='investigation' AND json_extract(body,'$.taskId')=? ORDER BY at DESC, seq DESC LIMIT 1`, taskID).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var rep model.Investigation
	if err := json.Unmarshal([]byte(raw), &rep); err != nil {
		return nil, err
	}
	return &rep, nil
}

// FinishCadoraIssueReport ends PM's look at an investigation that blames cadora, whatever PM concluded.
func (s *Store) FinishCadoraIssueReport(taskID string) error {
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		return removeCadoraIssueFlags(tx, taskID, t.Flags)
	})
}
