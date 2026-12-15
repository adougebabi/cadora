package store

import (
	"database/sql"
	"fmt"
	"strings"

	"cadora/internal/model"
)

// Orchestration self-check (docs/cadora-direction.md, B2). Code notices when the project stalls because
// work piled up on one bot that ran out of quota while another bot could work, and PM asks the person
// whether to add a cap on how many started tasks one bot may hold. A not-started task that only a bot of
// a higher level could take now is offered to the person too, instead of waiting. Started tasks always
// stay with their bot: its session and progress are there.

const (
	OrchWipKey     = "orch:bot-wip-cap" // the cap question is asked once per project
	OrchPileup     = 2                  // started tasks waiting on one out-of-quota bot that make a pile-up
	OrchOptCap2    = "cap2"
	OrchOptCap1    = "cap1"
	OrchOptNo      = "no"
	OrchOptStandIn = "standin"
	OrchOptWait    = "wait"

	decisionOrch    = "orchestration"
	decisionStandIn = "standin_level"
)

var sizeRank = map[string]int{"small": 1, "medium": 2, "large": 3}

func rankOf(size string) int {
	if r := sizeRank[size]; r > 0 {
		return r
	}
	return sizeRank["medium"]
}

// topLevel is the largest size a bot takes; a bot with no levels takes every size.
func topLevel(levels []string) int {
	if len(levels) == 0 {
		return sizeRank["large"]
	}
	top := 0
	for _, l := range levels {
		top = max(top, sizeRank[l])
	}
	return top
}

func levelName(size string) string {
	switch size {
	case "small":
		return "小"
	case "large":
		return "大"
	}
	return "中等"
}

// botStartedTasks are the tasks botID started and has not finished: its development began and the task
// is not done, canceled, or past development (waiting to merge). waiting keeps those not running now.
func botStartedTasks(tx dbq, botID string, waiting bool) []string {
	q := `SELECT t.id FROM tasks t WHERE t.bot_id=? AND t.kind<>'parent'
		AND t.state NOT IN ('done','canceled','awaiting_merge','integrating','triage')
		AND EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.kind='dev' AND r.started>0)`
	if waiting {
		q += ` AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=t.id AND n.state='running')`
	}
	rows, err := tx.Query(q+` ORDER BY t.id`, botID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		out = append(out, id)
	}
	return out
}

// underWipCap: the bot holds fewer started tasks than the project's cap (always true without a cap).
func underWipCap(tx dbq, cap int, botID string) bool {
	return cap <= 0 || len(botStartedTasks(tx, botID, false)) < cap
}

func projectWipCap(tx *sql.Tx, projectID string) int {
	p, err := projectTx(tx, projectID)
	if err != nil {
		return 0
	}
	return p.Settings.BotWipCap
}

func decisionAsked(tx *sql.Tx, projectID, key string) bool {
	var n int
	tx.QueryRow("SELECT COUNT(*) FROM decisions WHERE project_id=? AND report_key=?", projectID, key).Scan(&n)
	return n > 0
}

// orchestrationCheck looks, in every project without a cap, for a dev bot out of quota holding OrchPileup+
// started tasks that wait for it while another dev bot could work now, and asks the person once whether
// to cap started tasks per bot. Called from the sweep, after quotaTriage.
func (s *Store) orchestrationCheck(tx *sql.Tx, now int64) error {
	rows, err := tx.Query("SELECT id FROM projects ORDER BY created, id")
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
		if projectWipCap(tx, p) > 0 || decisionAsked(tx, p, OrchWipKey) {
			continue
		}
		brows, err := tx.Query("SELECT id, name FROM bots WHERE project_id=? AND role='dev' AND enabled=1 AND deleted=0 ORDER BY position, id", p)
		if err != nil {
			return err
		}
		type bot struct{ id, name string }
		var bots []bot
		for brows.Next() {
			var b bot
			brows.Scan(&b.id, &b.name)
			bots = append(bots, b)
		}
		brows.Close()
		for _, b := range bots {
			hold, held := botQuotaHold(tx, p, b.id, "dev")
			if !held {
				continue
			}
			waiting := botStartedTasks(tx, b.id, true)
			if len(waiting) < OrchPileup {
				continue
			}
			other, ok := pickStandInWith(tx, p, "dev", b.id, func([]string) bool { return true })
			if !ok {
				continue
			}
			d := &model.Decision{ProjectID: p, Kind: decisionOrch, CreatedAt: now, Recommendation: OrchOptCap2,
				Question: fmt.Sprintf("%s 名下有 %d 个已开工的任务（%s）都在等它的 %s 额度恢复，这段时间 %s 明明能干活却接不到。要不要加一条编排规则：同一个 bot 同时开工的任务不超过几个，新任务优先给别的 bot？",
					b.name, len(waiting), strings.Join(capList(waiting, 5), "、"), hold.account, other.name),
				Options: []model.Option{
					{ID: OrchOptCap2, Label: "最多 2 个", Detail: "一个 bot 额度用完，最多停 2 个任务", Recommended: true},
					{ID: OrchOptCap1, Label: "最多 1 个", Detail: "最分散，但同一个 bot 不能边等边接新活"},
					{ID: OrchOptNo, Label: "先不加", Detail: "保持现在的派法，这件事不再问"},
				}}
			if err := insertDecision(tx, d, OrchWipKey); err != nil {
				return err
			}
			break
		}
	}
	return nil
}

// askStandIn offers a not-started task whose bot is out of quota, and that no bot of its level can take
// now, to a bot of a higher level; the person decides (it costs more). Asked once per task and bot.
func (s *Store) askStandIn(tx *sql.Tx, now int64, projectID, taskID, kind, size, from string, hold quotaHold) error {
	need := rankOf(size)
	to, ok := pickStandInWith(tx, projectID, kind, from, func(lv []string) bool { return topLevel(lv) > need })
	if !ok {
		return nil
	}
	key := "standin:" + taskID + ":" + to.id
	if decisionAsked(tx, projectID, key) {
		return nil
	}
	fromName := firstNonEmpty(botName(tx, from), from)
	d := &model.Decision{ProjectID: projectID, TaskID: taskID, Kind: decisionStandIn, CreatedAt: now, Recommendation: OrchOptWait,
		Question: fmt.Sprintf("%s 是%s任务，还没开工。%s 的 %s 额度用完了（%s），能接%s任务的 bot 都没有额度。要不要交给平时接更大任务的 %s？它成本更高。",
			taskID, levelName(size), fromName, hold.account, strings.TrimSpace(s.limitHint(hold.reason, hold.until, hold.reset)), levelName(size), to.name),
		Options: []model.Option{
			{ID: OrchOptStandIn, Label: "交给 " + to.name, Detail: "现在就开工，成本更高"},
			{ID: OrchOptWait, Label: "等额度恢复", Detail: "保持原来的 bot", Recommended: true},
		}}
	return insertDecision(tx, d, key)
}

// applyOrchestration carries out the person's answer to an orchestration card.
func (s *Store) applyOrchestration(d model.Decision, kind string) error {
	switch kind {
	case decisionOrch:
		cap := map[string]int{OrchOptCap2: 2, OrchOptCap1: 1}[d.Choice]
		if cap == 0 {
			return nil
		}
		return s.write([]string{TopicProjects, TopicMessages}, func(tx *sql.Tx) error {
			if _, err := tx.Exec("UPDATE projects SET settings=json_set(settings,'$.botWipCap',?) WHERE id=?", cap, d.ProjectID); err != nil {
				return err
			}
			return mirrorPM(tx, s.now(), d.ProjectID, chatLine{Text: fmt.Sprintf("好，加上了：同一个 bot 同时开工的任务不超过 %d 个，新任务优先给别的 bot。项目设置里可以改。", cap)})
		})
	case decisionStandIn:
		if d.Choice != OrchOptStandIn {
			return nil
		}
		return s.write([]string{TopicTasks, TopicMessages, TopicBots}, func(tx *sql.Tx) error {
			return s.standInNow(tx, s.now(), d)
		})
	}
	return nil
}

// standInNow hands the task to the bot the card offered, if the task still waits, has not started, and its
// bot is still out of quota; otherwise the situation changed and nothing happens.
func (s *Store) standInNow(tx *sql.Tx, now int64, d model.Decision) error {
	var run, kind, bot string
	err := tx.QueryRow(`SELECT r.id, r.kind, r.bot_id FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE r.task_id=? AND r.kind IN ('dev','design','investigate','plan')
		AND ((r.state='queued' AND r.cancel=0) OR (r.state='suspended' AND t.state='parked'))
		ORDER BY r.rowid DESC LIMIT 1`, d.TaskID).Scan(&run, &kind, &bot)
	if err != nil {
		return nil
	}
	if started, _ := taskStarted(tx, d.TaskID); started {
		return nil
	}
	hold, held := botQuotaHold(tx, d.ProjectID, bot, kind)
	if !held {
		return nil
	}
	var key string
	tx.QueryRow("SELECT report_key FROM decisions WHERE id=?", d.ID).Scan(&key)
	toID := key[strings.LastIndex(key, ":")+1:]
	to, ok := pickStandInWith(tx, d.ProjectID, kind, bot, func([]string) bool { return true }, toID)
	if !ok {
		return nil
	}
	return s.quotaHandOver(tx, now, d.ProjectID, d.TaskID, kind, run, bot, hold, to)
}
