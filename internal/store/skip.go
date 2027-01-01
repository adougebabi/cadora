package store

import (
	"database/sql"
	"slices"

	"cadora/internal/model"
)

const (
	skipMenu = "详情菜单"
	skipCard = "决策卡片"
	skipPM   = "项目管理助手"
)

type skipPlan struct {
	verification              bool
	step, state, next, reason string
}

// Use the worker's actual step, never the free-form (possibly localized) failure.
func planSkip(t *model.Task) skipPlan {
	switch t.State {
	case "done", "canceled":
		return skipPlan{reason: "任务已结束，请查看运行记录"}
	case "paused":
		return skipPlan{reason: "任务已暂停，请先恢复运行"}
	case "awaiting_merge":
		return skipPlan{reason: "任务已在等待合并，请选择合并或打回"}
	}
	if t.Kind == "parent" {
		return skipPlan{step: "父任务卡片", next: "子任务照常进行"}
	}
	kind := t.CurrentRunKind
	if t.State == "verifying" && kind != "sync" {
		kind = "verify"
	} else if t.State != "parked" && t.State != "verifying" {
		return skipPlan{reason: "当前步骤不能跳过，请查看任务进度，等进入验收后再试"}
	}
	switch kind {
	case "verify":
		return skipPlan{verification: true, step: "验收", state: "awaiting_merge", next: "等待你合并"}
	case "dev":
		return skipPlan{step: "开发", state: "verifying", next: "已安排验收"}
	case "sync":
		return skipPlan{step: "同步代码", state: "verifying", next: "已安排验收"}
	case "resolve":
		return skipPlan{step: "自动处理冲突", state: "awaiting_merge", next: "请处理冲突后再合并"}
	case "integrate":
		return skipPlan{step: "自动合并", state: "awaiting_merge", next: "请检查分支后手动合并"}
	case "design":
		return skipPlan{step: "设计", state: "done", next: "后续任务不再等待原型"}
	case "knowledge":
		return skipPlan{step: "写入知识", state: "awaiting_merge", next: "请检查分支后手动合并"}
	case "investigate":
		return skipPlan{step: "调查", state: "done", next: "本次调查已结束"}
	}
	return skipPlan{reason: "无法确认卡住的步骤，请查看运行记录后重试任务"}
}

// SkipStep records the signed-in person separately from the UI entry point.
func (s *Store) SkipStep(id, user string) (*model.Task, error) {
	return s.skipTask(id, user, skipMenu)
}

func (s *Store) skipTask(id, user, source string) (*model.Task, error) {
	err := s.write([]string{TopicTasks, TopicMessages, TopicInbox, TopicBots}, func(tx *sql.Tx) error {
		_, err := s.skipStep(tx, id, user, source)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

func (s *Store) skipStep(tx *sql.Tx, id, user, source string) (*model.StepSkip, error) {
	t, err := taskTx(tx, id)
	if err != nil {
		return nil, err
	}
	plan := planSkip(t)
	if plan.reason != "" {
		return nil, fail(409, "SKIP", "%s", plan.reason)
	}
	now := s.now()
	f := flowTx{s: s, tx: tx, now: now, t: t}
	author := "user"
	if source == skipPM {
		author = "pm"
	}
	if source == skipCard && t.State != "parked" {
		return nil, fail(409, "SKIP", "任务进度已变化，请刷新后查看当前步骤")
	}
	if user == "" {
		user = "用户"
	}
	rec := &model.StepSkip{Step: plan.step, Next: plan.next, At: now, By: user, Source: source}
	if _, err := tx.Exec(`INSERT INTO step_skips(task_id,run_id,record) VALUES(?,coalesce((SELECT id FROM runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1),''),?)`, id, id, encodeJSON(rec)); err != nil {
		return nil, err
	}
	if _, err := resolveProblem(tx, t.ProjectID, "task:"+id); err != nil {
		return nil, err
	}
	if t.Kind == "parent" {
		return rec, f.containerAction("skip", author, "")
	}
	if err := cancelActive(tx, now, id); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`UPDATE tasks SET state=?,parked_reason='',updated=? WHERE id=?`, plan.state, now, id); err != nil {
		return nil, err
	}
	if author == "user" {
		if err := f.say("user", chatLine{Text: id + " 跳过" + plan.step + "吧"}); err != nil {
			return nil, err
		}
	}
	if plan.state == "verifying" {
		bot, err := f.queueVerify()
		if err != nil {
			return nil, err
		}
		return rec, f.say("pm", chatLine{Text: "我已跳过 " + id + " 的" + plan.step + "，" + at(tx, bot, "验收同事") + " 请接着验收", Mentions: []string{bot}})
	}
	if plan.verification {
		recordCalibration(tx, now, id, "skip_verify")
		if err := f.debt("跳过了验收，合并前没有自动检查"); err != nil {
			return nil, err
		}
	}
	return rec, f.say("pm", chatLine{Text: "我已跳过 " + id + " 的" + plan.step + "，" + plan.next})
}

func addSkipOption(tx *sql.Tx, d *model.Decision) error {
	t, err := taskTx(tx, d.TaskID)
	if err != nil {
		return err
	}
	if !t.CanSkip || t.State != "parked" {
		return nil
	}
	for _, o := range d.Options {
		if o.ID == "skip" {
			return nil
		}
	}
	index := len(d.Options)
	if index > 0 && d.Options[index-1].ID == "cancel" {
		index--
	}
	d.Options = slices.Insert(d.Options, index, model.Option{ID: "skip", Label: "跳过这一步", Detail: "跳过" + planSkip(t).step})
	return nil
}

// Cards are snapshots in both the inbox and chat. Upgrade outstanding flow questions too.
func upgradeSkipCards(tx *sql.Tx) error {
	rows, err := tx.Query(`SELECT id,task_id,options FROM decisions WHERE state='open'
 AND kind IN ('verify_failed','design_failed','knowledge_failed','merge_failed','merge_network','lost','rework_cap','task_budget','merge_conflict_cap')
 AND task_id IN (SELECT id FROM tasks WHERE state='parked') ORDER BY created DESC, rowid DESC`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var pending []model.Decision
	for rows.Next() {
		var d model.Decision
		var raw string
		if err := rows.Scan(&d.ID, &d.TaskID, &raw); err != nil {
			return err
		}
		decodeJSON(raw, &d.Options)
		pending = append(pending, d)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, d := range pending {
		if err := addSkipOption(tx, &d); err != nil {
			return err
		}
		options := encodeJSON(d.Options)
		// Cards from before report keys existed must also close on a menu action.
		if _, err := tx.Exec(`UPDATE decisions SET report_key='task:'||task_id WHERE id=? AND report_key=''
   AND NOT EXISTS (SELECT 1 FROM decisions WHERE report_key='task:'||?)`, d.ID, d.TaskID); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE decisions SET options=? WHERE id=?", options, d.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE messages SET body=json_set(body,'$.options',json(?)) WHERE kind='decision' AND json_valid(body) AND json_extract(body,'$.decisionId')=?`, options, d.ID); err != nil {
			return err
		}
	}
	return nil
}
