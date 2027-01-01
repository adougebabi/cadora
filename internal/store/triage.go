package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"cadora/internal/flow"

	"cadora/internal/model"
)

// PM triages a stuck verification before the person hears of it (2026-12-21: verification kept failing on
// criteria that could never pass — exact pixel sizes, copy nobody asked for — and at the rework cap the
// person could only skip it). Two moments hand the task to PM instead of back to the dev bot or to him:
//   - the same criterion fails two verifications in a row: another dev round with the same report rarely
//     helps, the criterion or the approach is wrong;
//   - the rework cap is reached.
//
// The task is parked with the flag pm_triage and reported to PM (key "triage:<rework count>"). In that turn
// PM may fix the criteria (update_task_criteria: the task is verified again), or retry it with concrete
// instructions (task_action back_to_dev). When PM does neither, or gives no answer within TriageStale, the
// person gets the usual decision card. A task is triaged at most once per rework count.

// TriageStale is how long a task may wait for PM's triage before the person is asked.
const TriageStale = 30 * time.Minute

const flagTriage = "pm_triage"

func triagedFlag(count int) string { return fmt.Sprintf("triaged:%d", count) }

// repeatedFails are the criteria that failed in the previous verification and fail again now.
func repeatedFails(before, now []model.Criterion) []string {
	prev := map[string]bool{}
	for _, c := range before {
		if c.Status == "fail" {
			prev[c.ID] = true
		}
	}
	var out []string
	for _, c := range now {
		if c.Status == "fail" && prev[c.ID] {
			out = append(out, c.ID)
		}
	}
	return out
}

// DisputeMark starts the line in a dev bot's summary that disputes a criterion or a check
// ("标准异议 C2：原因", "标准异议 c4：…", "标准异议 e2e-regression：…").
const DisputeMark = "标准异议"

// 2026-12-28: only "C<n>" was recognized, so a dispute of check c4 or of another task's regression script
// went unnoticed and the task went round verification for five hours.
var disputeLine = regexp.MustCompile(DisputeMark + `\s*([A-Za-z][\w.-]*)\s*[:：]\s*(.+)`)

// Disputes are the dev bot's dispute lines in a summary: the disputed id as written and the reason.
func Disputes(summary string) [][2]string {
	var out [][2]string
	for _, m := range disputeLine.FindAllStringSubmatch(summary, -1) {
		out = append(out, [2]string{m[1], strings.TrimSpace(m[2])})
	}
	return out
}

// DisputedChecks lists the disputes ("id：reason" lines) that name one of the failed checks, by its id or
// one of its criteria, ignoring case ("" when none).
func DisputedChecks(summary string, failed []flow.CheckResult) string {
	var out []string
	for _, d := range Disputes(summary) {
		for _, c := range failed {
			if strings.EqualFold(d[0], c.ID) || slices.ContainsFunc(c.Criteria, func(id string) bool { return strings.EqualFold(d[0], id) }) {
				out = append(out, d[0]+"："+d[1])
				break
			}
		}
	}
	return strings.Join(out, "\n")
}

// disputedFails lists the dev bot's disputes of what failed now: a failed criterion, or a failed check by
// its id ("" when none).
func disputedFails(summary string, now []model.Criterion, checks []flow.CheckResult) string {
	var failed []flow.CheckResult
	for _, c := range now {
		if c.Status == "fail" {
			failed = append(failed, flow.CheckResult{ID: c.ID})
		}
	}
	for _, c := range checks {
		if c.Status == "fail" || c.Status == "error" {
			failed = append(failed, c)
		}
	}
	return DisputedChecks(summary, failed)
}

// triaged: PM already triaged the task at its current rework count.
func (f *flowTx) triaged() bool { return hasFlag(f.t, triagedFlag(f.t.ReworkCount)) }

// triage parks the task for PM's triage (see the top of the file). repeated names the criteria that failed
// twice in a row ("" at the rework cap).
func (f *flowTx) triage(report string, repeated []string) error {
	why := fmt.Sprintf("打回 %d 次还没过", f.t.ReworkCount+1)
	if len(repeated) > 0 {
		why = strings.Join(repeated, "、") + " 连续两轮没过"
	}
	return f.triageWhy(report, why)
}

// triageWhy parks the task for PM's triage of its verification, saying why.
func (f *flowTx) triageWhy(report, why string) error {
	count := f.t.ReworkCount + 1
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', rework_count=?, last_report=?, parked_reason=?, updated=? WHERE id=?",
		count, report, why+"，PM 在判断是标准的问题还是做法的问题", f.now, f.t.ID); err != nil {
		return err
	}
	if err := addFlags(f.tx, f.t.ID, flagTriage, triagedFlag(count)); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: fmt.Sprintf("%s %s，我先看看是验收标准写得有问题，还是做法不对，再决定怎么改", f.t.ID, why), Detail: report})
}

// InTriage reports whether the task waits for PM's triage.
func (s *Store) InTriage(taskID string) bool {
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM tasks, json_each(tasks.flags) f WHERE tasks.id=? AND f.value=?", taskID, flagTriage).Scan(&n)
	return n > 0
}

// pendingTriageReports: tasks parked for PM's triage, reported once per rework count.
func (s *Store) pendingTriageReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.rework_count, t.reported, t.origin_conv, t.origin_msg,
		COALESCE((SELECT substr(f.value, length(?)+1) FROM json_each(t.flags) f WHERE f.value LIKE ?||'%'), '') FROM tasks t
		WHERE t.state='parked' AND EXISTS(SELECT 1 FROM json_each(t.flags) f WHERE f.value=?) ORDER BY t.updated`, flagTriageKind, flagTriageKind, flagTriage)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Report
	for rows.Next() {
		var r Report
		var count int
		var reported, kind string
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &count, &reported, &r.Conversation, &r.MessageID, &kind); err != nil {
			return nil, err
		}
		r.Key = fmt.Sprintf("triage:%d", count)
		if kind != "" {
			r.Key = "triage:" + kind
		}
		if r.Key == reported {
			continue
		}
		if r.Conversation == "" {
			r.Conversation = "pm:" + r.ProjectID
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ---------- engineering stops (2c) ----------
//
// A merge that keeps conflicting, a merge check that fails, a verification that cannot even start, a
// knowledge, plan or design run that cannot be retried by itself: these are engineering problems, and
// he could only press "retry" on them. PM gets them first (flag triage_kind:<kind>, report key
// "triage:<kind>"): retry the step, hand it to another bot, or open an investigation. When PM does none
// of it, he gets the card as before. Each kind is triaged once per task.

const flagTriageKind = "triage_kind:"

func triagedKindFlag(kind string) string { return "triaged_kind:" + kind }

// triageKind is the engineering stop PM triages ("" for a verification triage or none).
func triageKind(t *model.Task) string {
	for _, f := range t.Flags {
		if k, ok := strings.CutPrefix(f, flagTriageKind); ok {
			return k
		}
	}
	return ""
}

// engineeringWhat says what stopped, for the group line.
func engineeringWhat(kind string) string {
	return map[string]string{
		"merge_conflict_cap": "的合并冲突处理到上限了",
		"merge_check":        "的合并检查没过",
		"merge_failed":       "的合并连续没成功",
		stopMergeNetwork:     "的合并连续多次连不上 GitHub，先停下了",
		"verify_failed":      "的验收没跑起来",
		"verify_env":         "的验收环境出了问题（浏览器、服务或检查脚本跑不起来）",
		"knowledge_failed":   "的知识没写进仓库",
		"plan_failed":        "的技术方案没写出来",
		stopJourney:          "整个功能没走通",
		stopRepro:            "没能复现问题",
		"design_failed":      "的设计停下来了",
		stopRepeat:           "连续两次因为同一个原因失败",
		stopToolBlocked:      "要用的工具被引擎的权限拦住了",
	}[kind]
}

// triageEngineering hands an engineering stop to PM first. It reports false when PM already had this kind
// of stop for the task: the caller then asks him.
func (f *flowTx) triageEngineering(kind, reason string) (bool, error) {
	if hasFlag(f.t, triagedKindFlag(kind)) || f.s == nil {
		return false, nil
	}
	if err := addFlags(f.tx, f.t.ID, flagTriage, flagTriageKind+kind, triagedKindFlag(kind)); err != nil {
		return false, err
	}
	return true, f.say("pm", chatLine{Text: fmt.Sprintf("%s%s，我先看看能不能自己处理", f.t.ID, firstNonEmpty(engineeringWhat(kind), "停下来了")), Detail: reason})
}

// FinishTriage ends PM's triage of a task: when PM fixed the criteria or retried it, nothing more; when the
// task is still parked, the person gets the decision card PM could not spare him.
func (s *Store) FinishTriage(taskID string) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if !hasFlag(t, flagTriage) {
			return nil
		}
		kind := triageKind(t)
		if err := removeFlag(tx, taskID, flagTriage); err != nil {
			return err
		}
		if kind != "" {
			if err := removeFlag(tx, taskID, flagTriageKind+kind); err != nil {
				return err
			}
		}
		if t.State != "parked" {
			return nil // PM fixed the criteria, retried it or handed it on
		}
		p, err := projectTx(tx, t.ProjectID)
		if err != nil {
			return err
		}
		f := &flowTx{s: s, tx: tx, now: s.now(), t: t, p: p}
		switch kind {
		case "":
		case "merge_conflict_cap":
			var tried int
			tx.QueryRow("SELECT conflict_count FROM tasks WHERE id=?", taskID).Scan(&tried)
			return f.conflictCapCard(tried, f.conflictFiles(), t.LastReport)
		case "merge_check":
			return f.mergeCheckCard(t.ParkedReason)
		default:
			return f.parkCard(kind, t.ParkedReason)
		}
		if _, err := tx.Exec("UPDATE tasks SET parked_reason=? WHERE id=?", fmt.Sprintf("打回 %d 次，PM 也没找到改法，等你决定", t.ReworkCount), taskID); err != nil {
			return err
		}
		return f.reworkCapCard(t.ReworkCount, t.LastReport)
	})
}

// FinishStaleTriages hands tasks PM has not triaged within TriageStale to the person.
func (s *Store) FinishStaleTriages() error {
	// Also clears the flag of a task PM moved on from in another turn (retried, canceled).
	rows, err := s.db.Query(`SELECT t.id FROM tasks t WHERE (t.state<>'parked' OR t.updated<?)
		AND EXISTS(SELECT 1 FROM json_each(t.flags) f WHERE f.value=?)`, s.now()-TriageStale.Milliseconds(), flagTriage)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.FinishTriage(id); err != nil {
			return err
		}
	}
	return rows.Err()
}
