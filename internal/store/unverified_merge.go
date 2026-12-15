package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"cadora/internal/model"
)

const unverifiedMergeKey = "unverifiedMerge"

type unverifiedMergeCriterion struct {
	ID          string `json:"id"`
	Description string `json:"description"`
}

type unverifiedMergeData struct {
	RunID              string                     `json:"runId"`
	TotalChecks        int                        `json:"totalChecks"`
	PassedChecks       int                        `json:"passedChecks"`
	UnverifiedCriteria []unverifiedMergeCriterion `json:"unverifiedCriteria"`
	Branch             string                     `json:"branch"`
	State              string                     `json:"state"`
	ConfirmedBy        string                     `json:"confirmedBy,omitempty"`
	ConfirmedAt        int64                      `json:"confirmedAt,omitempty"`
	MergeSHA           string                     `json:"mergeSha,omitempty"`
	TargetBranch       string                     `json:"targetBranch,omitempty"`
	ReturnedBy         string                     `json:"returnedBy,omitempty"`
	ReturnedAt         int64                      `json:"returnedAt,omitempty"`
}

func buildUnverifiedMerge(t *model.Task, a *model.AcceptanceResult, criteria []model.Criterion) unverifiedMergeData {
	data := unverifiedMergeData{
		RunID: a.RunID, TotalChecks: a.Total, Branch: t.Branch, State: "pending",
		UnverifiedCriteria: make([]unverifiedMergeCriterion, 0, a.Unverified),
	}
	for _, check := range a.Items {
		if check.Status == "pass" {
			data.PassedChecks++
		}
	}
	for _, criterion := range criteria {
		if criterion.Status == "unverified" {
			data.UnverifiedCriteria = append(data.UnverifiedCriteria, unverifiedMergeCriterion{
				ID: criterion.ID, Description: strings.TrimSpace(criterion.Text),
			})
		}
	}
	return data
}

// Look up the card for the current verdict. During a conflict repair the original
// confirmation still applies, even if the repair ran verification again.
func (f *flowTx) unverifiedMergeCard(confirmed bool) (string, unverifiedMergeData, error) {
	var id, raw string
	var data unverifiedMergeData
	a := loadAcceptance(f.tx, f.t.ID)
	if a == nil {
		return "", data, nil
	}
	group, pm := "group:"+f.t.ProjectID, "pm:"+f.t.ProjectID
	query := `SELECT id, coalesce(json_extract(body,'$.unverifiedMerge'),'') FROM messages
		WHERE conversation_id IN (?,?) AND kind='result' AND json_extract(body,'$.taskId')=?`
	args := []any{group, pm, f.t.ID}
	switch {
	case confirmed && f.repairing():
		query += ` AND json_extract(body,'$.unverifiedMerge.state')='confirmed'`
	case confirmed:
		query += ` AND json_extract(body,'$.unverifiedMerge.state')='confirmed'
			AND json_extract(body,'$.unverifiedMerge.runId')=?`
		args = append(args, a.RunID)
	default:
		if a.State != "passed" || a.Unverified == 0 {
			return "", data, nil
		}
		// Cards created before the structured payload lived in PM chat and shared
		// the end timestamp of their acceptance result.
		query += ` AND ((json_extract(body,'$.unverifiedMerge.state')='pending'
			AND json_extract(body,'$.unverifiedMerge.runId')=?) OR
			(conversation_id=? AND at=? AND json_extract(body,'$.unverified')>0
			AND json_array_length(body,'$.actions')>0 AND json_type(body,'$.unverifiedMerge') IS NULL))`
		args = append(args, a.RunID, pm, a.EndedAt)
	}
	err := f.tx.QueryRow(query+" ORDER BY seq DESC LIMIT 1", args...).Scan(&id, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return "", data, nil
	}
	if err != nil {
		return "", data, err
	}
	if raw == "" {
		return id, buildUnverifiedMerge(f.t, a, f.t.Criteria), nil
	}
	err = json.Unmarshal([]byte(raw), &data)
	return id, data, err
}

func (f *flowTx) decideUnverifiedMerge(action, by string) (bool, error) {
	if f.t.State != "awaiting_merge" || (action != "merge" && action != "back") {
		return false, nil
	}
	id, data, err := f.unverifiedMergeCard(false)
	if err != nil || id == "" {
		return false, err
	}
	headline := "已确认，等待合并"
	if action == "merge" {
		data.State, data.ConfirmedBy, data.ConfirmedAt = "confirmed", firstNonEmpty(by, "user"), f.now
	} else {
		data.State, data.ReturnedBy, data.ReturnedAt = "returned", firstNonEmpty(by, "user"), f.now
		headline = "已打回修改"
	}
	return true, f.updateUnverifiedMergeCard(id, data, headline)
}

func (f *flowTx) finishUnverifiedMerge(sha, target string, alreadyIncluded bool) (bool, error) {
	id, data, err := f.unverifiedMergeCard(true)
	if err != nil || id == "" {
		return false, err
	}
	data.State, data.MergeSHA, data.TargetBranch = "merged", sha, target
	headline := "已人工确认并合并至 " + target
	if alreadyIncluded {
		headline = target + " 已包含全部改动"
	} else if sha != "" {
		headline += "（" + shortSHA(sha) + "）"
	}
	return true, f.updateUnverifiedMergeCard(id, data, headline)
}

func (f *flowTx) updateUnverifiedMergeCard(id string, data unverifiedMergeData, headline string) error {
	body := `json_set(body,'$.unverifiedMerge',json(?),'$.actions',json('[]'),'$.headline',?)`
	args := []any{encodeJSON(data), headline}
	if data.MergeSHA != "" {
		ref := map[string]string{"kind": "commit", "id": shortSHA(data.MergeSHA), "sha": data.MergeSHA}
		if url := CommitWebURL(f.p.Repo, data.MergeSHA); url != "" {
			ref["url"] = url
		}
		body = `json_set(` + body + `,'$.refs',json_insert(coalesce(json_extract(body,'$.refs'),'[]'),'$[#]',json(?)))`
		args = append(args, encodeJSON(ref))
	}
	_, err := f.tx.Exec("UPDATE messages SET body="+body+" WHERE id=?", append(args, id)...)
	return err
}
