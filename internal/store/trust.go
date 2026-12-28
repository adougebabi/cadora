package store

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// Trust dial (docs: next-iteration P1). A category of task (label + size, e.g. "bug/small") earns
// auto-merge from its record: its last TrustRecord merged tasks were never sent back by him and every
// acceptance criterion of them was proved by a machine check, not only judged by the AI verify bot. The
// system then asks him once whether such tasks may merge on their own when verification passes fully.
// A send-back or reopen of a task in a trusted category revokes it at once, and its record starts again.

// TrustRecord is how many recent merged tasks of a category must be clean before it is proposed.
const TrustRecord = 10

const (
	decisionTrust = "trust"
	TrustOptYes   = "trust"
	TrustOptNo    = "keep_waiting"
)

// taskCategories are the categories a task belongs to: each of its labels with its size.
func taskCategories(labels []string, size string) []string {
	if size == "" {
		size = "medium"
	}
	var out []string
	for _, l := range labels {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l+"/"+size)
		}
	}
	return out
}

// categoryName is a category in words: "bug · 小".
func categoryName(cat string) string {
	label, size, _ := strings.Cut(cat, "/")
	return label + " · " + levelName(size)
}

// trustedMerge reports whether a fully verified task may merge on its own because its category is
// trusted: every criterion passed on a machine check (an AI-only pass still waits for him).
func trustedMerge(st model.ProjectSettings, t *model.Task, v flow.Verdict) bool {
	if len(st.TrustedCategories) == 0 || !v.Verified() || len(v.Criteria) == 0 {
		return false
	}
	for _, c := range v.Criteria {
		if c.Status != "pass" || c.Proof != "check" {
			return false
		}
	}
	for _, cat := range taskCategories(t.Labels, t.Size) {
		if slices.Contains(st.TrustedCategories, cat) {
			return true
		}
	}
	return false
}

// personSentBack reports whether he ever sent the task back: a rejection with notes, a plain send-back
// from the merge card, a returned "merge unverified changes" card, or a reopen.
func personSentBack(tx *sql.Tx, projectID, taskID string) bool {
	var n int
	tx.QueryRow("SELECT COUNT(*) FROM rejection_notes WHERE task_id=? AND by<>?", taskID, RejectByPM).Scan(&n)
	if n > 0 {
		return true
	}
	tx.QueryRow(`SELECT COUNT(*) FROM messages WHERE conversation_id=? AND (
			(kind='dispatch' AND json_extract(body,'$.taskId')=? AND json_extract(body,'$.rework')=1
				AND (json_extract(body,'$.note') LIKE '被你打回%' OR json_extract(body,'$.note') LIKE '他看了%'))
			OR (kind='result' AND json_extract(body,'$.taskId')=? AND json_extract(body,'$.unverifiedMerge.state')='returned'))`,
		"group:"+projectID, taskID, taskID).Scan(&n)
	if n > 0 {
		return true
	}
	// A reopen leaves his line "T-x 重新打开再做一轮" (userActionText) in the chat.
	tx.QueryRow(`SELECT COUNT(*) FROM messages WHERE conversation_id IN (?,?) AND author='user'
		AND json_extract(body,'$.text') LIKE ?`, "group:"+projectID, "pm:"+projectID, taskID+" 重新打开%").Scan(&n)
	return n > 0
}

// trustCheck asks, in every project, about each category whose last TrustRecord merged tasks (since it
// was last revoked) are clean. Asked once per category and record (the key carries the newest task).
// Called from the sweep.
func (s *Store) trustCheck(tx *sql.Tx, now int64) error {
	rows, err := tx.Query("SELECT id FROM projects WHERE " + realProject + " ORDER BY created, id")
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
	for _, p := range projects {
		if err := s.trustCheckProject(tx, now, p); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) trustCheckProject(tx *sql.Tx, now int64, projectID string) error {
	pr, err := projectTx(tx, projectID)
	if err != nil {
		return nil
	}
	st := pr.Settings
	if st.AutoMerge {
		return nil // everything merges on its own already
	}
	rows, err := tx.Query(`SELECT id, labels, size, criteria, updated FROM tasks
		WHERE project_id=? AND state='done' AND kind='dev' ORDER BY updated DESC LIMIT 500`, projectID)
	if err != nil {
		return err
	}
	type done struct {
		id       string
		criteria []model.Criterion
	}
	byCat := map[string][]done{}
	var order []string
	for rows.Next() {
		var id, labels, size, crit string
		var updated int64
		if err := rows.Scan(&id, &labels, &size, &crit, &updated); err != nil {
			rows.Close()
			return err
		}
		var ls []string
		decodeJSON(labels, &ls)
		var cs []model.Criterion
		decodeJSON(crit, &cs)
		for _, cat := range taskCategories(ls, size) {
			if slices.Contains(st.TrustedCategories, cat) || updated <= st.TrustRevoked[cat] || len(byCat[cat]) >= TrustRecord {
				continue
			}
			if _, seen := byCat[cat]; !seen {
				order = append(order, cat)
			}
			byCat[cat] = append(byCat[cat], done{id, cs})
		}
	}
	rows.Close()
	for _, cat := range order {
		tasks := byCat[cat]
		if len(tasks) < TrustRecord {
			continue
		}
		key := "trust:" + cat + ":" + tasks[0].id
		if decisionAsked(tx, projectID, key) {
			continue
		}
		clean := true
		for _, t := range tasks {
			if len(t.criteria) == 0 || personSentBack(tx, projectID, t.id) {
				clean = false
				break
			}
			for _, c := range t.criteria {
				if c.Status != "pass" || c.Proof != "check" {
					clean = false
				}
			}
			if !clean {
				break
			}
		}
		if !clean {
			continue
		}
		ids := make([]string, len(tasks))
		for i, t := range tasks {
			ids[i] = t.id
		}
		d := &model.Decision{ProjectID: projectID, Kind: decisionTrust, CreatedAt: now, Recommendation: TrustOptYes,
			Question: fmt.Sprintf("「%s」最近 %d 个合并的任务（%s）你都没有打回，验收标准也全部由机器检查证明。以后这类任务验收全部通过、而且每条标准都有机器检查时，就不等你点合并、直接合并吗？",
				categoryName(cat), len(tasks), strings.Join(capList(ids, 5), "、")),
			Options: []model.Option{
				{ID: TrustOptYes, Label: "以后自动合并", Detail: "出一次问题（你打回或重新打开这类任务）就自动恢复成等你合并", Recommended: true},
				{ID: TrustOptNo, Label: "还是等我合并", Detail: "这批记录不再问；之后再攒满一批会再问"},
			}}
		if err := insertDecision(tx, d, key); err != nil {
			return err
		}
	}
	return nil
}

// applyTrust adds the category of a trust decision he accepted to the project's trusted categories.
func (s *Store) applyTrust(d model.Decision) error {
	if d.Choice != TrustOptYes {
		return nil
	}
	var key string
	s.db.QueryRow("SELECT report_key FROM decisions WHERE id=?", d.ID).Scan(&key)
	parts := strings.Split(key, ":")
	if len(parts) < 3 {
		return nil
	}
	cat := parts[1]
	return s.write([]string{TopicProjects, TopicMessages}, func(tx *sql.Tx) error {
		pr, err := projectTx(tx, d.ProjectID)
		if err != nil {
			return err
		}
		st := pr.Settings
		if slices.Contains(st.TrustedCategories, cat) {
			return nil
		}
		st.TrustedCategories = append(st.TrustedCategories, cat)
		if _, err := tx.Exec("UPDATE projects SET settings=json_set(settings,'$.trustedCategories',json(?)) WHERE id=?", encodeJSON(st.TrustedCategories), d.ProjectID); err != nil {
			return err
		}
		return mirrorPM(tx, s.now(), d.ProjectID, chatLine{Text: fmt.Sprintf("好，「%s」的任务以后验收全部通过、每条标准都有机器检查时直接合并。你打回或重新打开一个这类任务，我就恢复成等你合并。", categoryName(cat))})
	})
}

// revokeTrust: he sent back or reopened t. Any trusted category of t goes back to waiting for him, its
// record starts again from now, and PM says so.
func revokeTrust(tx *sql.Tx, now int64, t *model.Task, how string) error {
	pr, err := projectTx(tx, t.ProjectID)
	if err != nil {
		return nil
	}
	st := pr.Settings
	var revoked []string
	for _, cat := range taskCategories(t.Labels, t.Size) {
		if i := slices.Index(st.TrustedCategories, cat); i >= 0 {
			st.TrustedCategories = slices.Delete(st.TrustedCategories, i, i+1)
			revoked = append(revoked, cat)
		}
	}
	if len(revoked) == 0 {
		return nil
	}
	if st.TrustRevoked == nil {
		st.TrustRevoked = map[string]int64{}
	}
	names := make([]string, len(revoked))
	for i, cat := range revoked {
		st.TrustRevoked[cat] = now
		names[i] = "「" + categoryName(cat) + "」"
	}
	if _, err := tx.Exec("UPDATE projects SET settings=json_set(settings,'$.trustedCategories',json(?),'$.trustRevoked',json(?)) WHERE id=?",
		encodeJSON(orEmpty(st.TrustedCategories)), encodeJSON(st.TrustRevoked), t.ProjectID); err != nil {
		return err
	}
	return mirrorPM(tx, now, t.ProjectID, chatLine{Text: fmt.Sprintf("你%s了 %s，%s这类任务恢复成等你合并。之后再连续 %d 个没问题，我会再问你。", how, t.ID, strings.Join(names, "、"), TrustRecord)})
}
