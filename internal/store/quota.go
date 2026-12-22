package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
)

type limitRecord struct {
	engine.QuotaReport
	RunID     string `json:"runId"`
	SpaceID   string `json:"spaceId"`
	BotID     string `json:"botId,omitempty"` // the bot whose run hit it; the pause applies to it only (T-303)
	Engine    string `json:"engine"`
	CheckedAt int64  `json:"checkedAt"`
	ResetAt   int64  `json:"resetAt"` // reported, even if already stale
	RetryAt   int64  `json:"retryAt"`
	Failures  int    `json:"failures,omitempty"`
}

func (r limitRecord) reason() string {
	if r.Failures > 0 {
		return fmt.Sprintf("本地暂停，连续 %d 次很快就失败（不足 %d 分钟且无提交），详见 %s 日志", r.Failures, int(QuickFailure.Minutes()), r.RunID)
	}
	if text := apiSourceText(r.Source); text != "" {
		// API engine: the API's own answer is the evidence; there is no subscription window.
		text += "，接口 " + firstNonEmpty(r.Account, "未上报")
		if r.Raw != "" {
			text += "，原始回复：" + truncate(r.Raw, 160)
		}
		text += "，详见 " + r.RunID + " 日志"
		if r.Source == "api_rate_limit" && r.ResetAt <= r.CheckedAt {
			text += "，接口没给重试时间，按本地规则等待 1 小时"
		}
		return text
	}
	source := r.shortReason()
	if r.Account != "" {
		source += "，账号 " + r.Account
	} else {
		source += "，账号未上报"
	}
	switch r.Window {
	case "":
		source += "，窗口未上报"
	case "five_hour":
		source += "，5 小时窗口"
	case "seven_day":
		source += "，7 天窗口"
	default:
		source += "，" + r.Window + " 窗口"
	}
	number := func(n *float64) string {
		if n == nil {
			return "未知"
		}
		return fmt.Sprintf("%.6g%s", *n, r.Unit)
	}
	source += fmt.Sprintf("，剩余 %s / 上限 %s，详见 %s 日志", number(r.Remaining), number(r.Limit), r.RunID)
	if r.ResetAt <= r.CheckedAt {
		source += "，无有效重置时间，按本地规则等待 1 小时"
	}
	return source
}

func (r limitRecord) shortReason() string {
	if text := apiSourceText(r.Source); text != "" {
		return text
	}
	source := "引擎报告额度用尽"
	switch r.Source {
	case "auth":
		source = "引擎鉴权失败，请检查登录状态或密钥"
	case "text":
		source = "引擎报错匹配限额关键词"
	case "custom":
		source = "引擎报错匹配自定义限额标志"
	case "429":
		source = "引擎返回 429 限流"
	case "rate_limit_event":
		source = "引擎报告窗口受限"
	}
	return source
}

// Keep the evidence on the original wait message even after the account is cleared.
func (r limitRecord) chatCard(taskID string) map[string]any {
	card := map[string]any{
		"target":     model.QuotaTarget{SpaceID: r.SpaceID, Name: r.Engine},
		"reminderId": "quota:" + r.SpaceID + ":" + r.Engine,
		"botId":      r.BotID,
		"taskIds":    []string{taskID},
		"runId":      r.RunID,
		"reason":     r.shortReason(),
		"remaining":  r.Remaining,
		"limit":      r.Limit,
		"unit":       r.Unit,
		"window":     r.Window,
	}
	if apiManualSource(r.Source) {
		card["manualOnly"] = true
	} else if r.ResetAt <= r.CheckedAt {
		card["waitMinutes"] = (r.RetryAt - r.CheckedAt) / time.Minute.Milliseconds()
	}
	return card
}

func (r limitRecord) save(tx *sql.Tx) error {
	if _, err := tx.Exec("UPDATE runs SET limit_record=? WHERE id=?", encodeJSON(r), r.RunID); err != nil {
		return err
	}
	if r.Failures == 0 {
		if _, err := tx.Exec(`DELETE FROM inbox_dismissed WHERE item_key=?
			AND NOT EXISTS (SELECT 1 FROM engine_accounts WHERE space_id=? AND engine=? AND state='limited' AND limit_source!='quick_failure')`, "quota:"+r.SpaceID+":"+r.Engine, r.SpaceID, r.Engine); err != nil {
			return err
		}
	}
	// T-303: only the bot that hit it stops; a second bot hitting it pauses the whole account. The first
	// probe is due after ProbeInterval; a repeat on the same pause replaces its fields, not adds history.
	scope := limitScope(tx, r.SpaceID, r.Engine, r.BotID)
	reason := r.reason() + "；" + scopeText(tx, scope)
	if _, err := tx.Exec(`UPDATE engine_accounts SET reset_id=0,state='limited', limited_until=?, limit_reason=?, limit_reset=?, limit_source=?,
		limit_bot=?, probe_at=?, probe_note='', probes=0 WHERE space_id=? AND engine=?`,
		r.RetryAt, reason, r.ResetAt > r.CheckedAt, r.Source, scope, r.CheckedAt+ProbeInterval.Milliseconds(), r.SpaceID, r.Engine); err != nil {
		return err
	}
	bestEffort(tx, "额度记录 "+r.RunID, func() error { return r.noteLimit(tx) })
	return nil
}

func (s *Store) limitHint(reason string, until int64, reset bool) string {
	if reason == "" {
		reason = "暂停原因未记录"
	}
	if until <= s.now() {
		return reason + "，已到重试时间，等待重新检测"
	}
	if until-s.now() > (apiManualPause - 24*time.Hour).Milliseconds() {
		// An invalid API key or an empty balance: no retry time, a person has to act.
		return reason + "；更新 API key 或充值后自动继续，也可以就地解除或改回订阅 CLI"
	}
	at := atBeijing(until, "01-02 15:04")
	if reset {
		return reason + "，预计 " + at + " 重置后重试"
	}
	if strings.Contains(reason, "很快就失败") {
		return reason + "，" + at + " 后重试" // a local pause for failing fast, not a quota
	}
	// No reset time from the engine: what it waits for is the quota itself; the time is only the next check.
	return reason + "，没有明确恢复时间，等额度恢复，" + at + " 后重试"
}

// A real quota failure after reset stays failed in history but its task
// can resume when the account is usable again.
const quotaWaitingRun = `(r.state='suspended' OR (r.state='failed' AND r.quota_reset_id<>0 AND json_extract(NULLIF(r.result,''),'$.outcome')='quota'))`

// A parked task may outlive the original pause or another run may extend it.
func (s DBReader) refreshSuspension(t *model.Task) {
	s.fillAPIEngine(t)
	if t.State != "parked" {
		return
	}
	var name, reason, spaceID, state, note string
	var until, probeAt int64
	var reset, limited, localPause bool
	err := s.scan(`SELECT r.engine,r.space_id,r.state,e.engine IS NOT NULL,coalesce(e.limit_source='quick_failure',0),coalesce(e.limit_reason,''),coalesce(e.limited_until,0),coalesce(e.limit_reset,0),
 coalesce(e.probe_at,0),coalesce(e.probe_note,'')
 FROM runs r LEFT JOIN engine_accounts e ON e.space_id=r.space_id AND e.engine=r.engine AND `+accountBlocks("e", "r.bot_id")+`
 WHERE r.task_id=? AND `+quotaWaitingRun+` AND NOT EXISTS(SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid)`, []any{t.ID}, &name, &spaceID, &state, &limited, &localPause, &reason, &until, &reset, &probeAt, &note)
	if err == nil && limited {
		t.QuotaTarget = &model.QuotaTarget{SpaceID: spaceID, Name: name, LocalPause: localPause}
	}
	if err == nil {
		t.QueueWait = "quota"
		if state == "suspended" {
			suffix := "，可用后自动续跑"
			if started, _ := readTaskStarted(s.scan, s.query, t.ID); started {
				// T-158: a started task is kept for its own bot, which carries on once the quota is back.
				suffix = "，已开工，额度恢复后由 " + firstNonEmpty(readBotName(s.scan, t.BotID), "原 bot") + " 接着做"
			}
			t.ParkedReason = name + " " + s.limitHint(reason, until, reset) + s.probeHint(probeAt, note) + suffix
		}
	}
}

// resumedRun is a quota-waiting step queued again by resumeQuota.
type resumedRun struct{ task, bot, run string }

// An explicit reset (or a probe that found the engine usable) resumes just the affected account, with
// summary written on the retired run. Sweep checks all accounts. A run waits only for a pause that applies
// to its own bot (T-303).
func resumeQuota(tx *sql.Tx, now int64, spaceID, name, summary string) ([]resumedRun, error) {
	return resumeQuotaRuns(tx, now, spaceID, name, summary, false)
}

func resumeQuotaRuns(tx *sql.Tx, now int64, spaceID, name, summary string, manual bool) ([]resumedRun, error) {
	rows, err := tx.Query(`SELECT r.id, r.task_id, r.bot_id, r.kind, r.engine, r.attempt, r.space_id,t.project_id FROM runs r JOIN tasks t ON t.id=r.task_id
			JOIN bots b ON b.id=r.bot_id AND b.enabled AND NOT b.deleted
			WHERE `+quotaWaitingRun+`
            AND (?='' OR (r.space_id=? AND r.engine=?)) AND t.state='parked' AND (t.kind<>'design' OR r.kind='design')
			AND NOT EXISTS (SELECT 1 FROM runs newer WHERE newer.task_id=r.task_id AND newer.rowid>r.rowid)
			AND EXISTS (SELECT 1 FROM engine_accounts e WHERE e.space_id=b.engine_space_id AND e.engine=r.engine AND `+accountOpen("e", "r.bot_id")+` AND (r.state='suspended' OR e.space_id=r.space_id))`, spaceID, spaceID, name)
	if err != nil {
		return nil, err
	}
	type account struct{ project, space, engine string }
	type sus struct {
		account
		id, task, bot, kind string
		attempt             int
	}
	var ss []sus
	requeued := map[account][]string{}
	for rows.Next() {
		var x sus
		if err := rows.Scan(&x.id, &x.task, &x.bot, &x.kind, &x.engine, &x.attempt, &x.space, &x.project); err != nil {
			rows.Close()
			return nil, err
		}
		ss = append(ss, x)
		requeued[x.account] = append(requeued[x.account], x.task)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if summary == "" {
		summary = "引擎曾受限，已由新的运行接续"
	}
	var resumed []resumedRun
	for _, x := range ss {
		if _, err := tx.Exec("UPDATE runs SET state='failed', summary=? WHERE id=? AND state='suspended'", summary, x.id); err != nil {
			return nil, err
		}
		id, err := nextID(tx, "run", "R-")
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?,?,?,?,'',?,'queued',0,?,?,'排队中')", id, x.task, x.kind, x.bot, x.engine, now, x.attempt); err != nil {
			return nil, err
		}
		if _, err := tx.Exec("UPDATE tasks SET state='ready', parked_reason='', updated=? WHERE id=?", now, x.task); err != nil {
			return nil, err
		}
		if _, err := tx.Exec("UPDATE bots SET status='idle', activity='' WHERE id=? AND status='stuck'", x.bot); err != nil {
			return nil, err
		}
		// Only mark the exact suspended run that actually received a successor.
		if _, err := tx.Exec(`UPDATE messages SET body=json_set(body,'$.quota.released',
          json_object('at',?,'manual',json(?),'requeued',json(?)))
          WHERE id IN (SELECT message_id FROM task_waits WHERE task_id=?)
          AND json_extract(body,'$.quota.runId')=?`, now, encodeJSON(manual), encodeJSON(requeued[x.account]), x.task, x.id); err != nil {
			return nil, err
		}
		resumed = append(resumed, resumedRun{task: x.task, bot: x.bot, run: id})
	}
	return resumed, nil
}

// ResetQuota lifts a quota limit or a local pause. The audit entry is immutable.
func (s *Store) ResetQuota(spaceID, name, user string, cancelID int64) error {
	return s.write([]string{TopicSpaces, TopicTasks, TopicBots, TopicInbox, TopicMessages}, func(tx *sql.Tx) error {
		now := s.now()
		if cancelID != 0 {
			return fail(409, "STATE", "一次性解除不能撤销")
		}
		// T-306: a local pause (repeated quick failures) can be lifted here too. Lifting only skips the
		// block: a real failure afterwards is still recorded as one.
		var localPause bool
		err := tx.QueryRow("SELECT limit_source='quick_failure' FROM engine_accounts WHERE space_id=? AND engine=? AND state='limited'", spaceID, name).Scan(&localPause)
		if errors.Is(err, sql.ErrNoRows) {
			return fail(409, "STATE", "该引擎当前没有受限或暂停，无需解除")
		} else if err != nil {
			return err
		}
		var id int64
		if err := tx.QueryRow("INSERT INTO quota_resets(space_id,engine,actor,at,local_pause) VALUES(?,?,?,?,?) RETURNING id", spaceID, name, user, now, localPause).Scan(&id); err != nil {
			return err
		}
		// Without a parked run, ask the node to test the same bot on its next
		// heartbeat. Keep the evidence and scope until ReportProbe answers.
		if !localPause && name != engine.APIEngineLabel && spaceHasFeature(tx, spaceID, FeatureProbe) {
			res, err := tx.Exec(`UPDATE engine_accounts SET probe_at=?,probe_note='正在重试',reset_id=0
				WHERE space_id=? AND engine=? AND NOT EXISTS (
					SELECT 1 FROM runs r JOIN tasks t ON t.id=r.task_id
					WHERE r.space_id=? AND r.engine=? AND t.state='parked' AND `+quotaWaitingRun+`
					AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid))`, now, spaceID, name, spaceID, name)
			if err != nil {
				return err
			}
			if n, err := res.RowsAffected(); err != nil || n > 0 {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE engine_accounts SET `+clearLimit+`,reset_id=0,fails=0
			WHERE space_id=? AND engine=?`, spaceID, name); err != nil {
			return err
		}
		resumed, err := resumeQuotaRuns(tx, now, spaceID, name, "已手动解除限制，重新排队", true)
		if err != nil || len(resumed) == 0 {
			return err
		}
		// Only the retry owns the audit ID. Other runs use normal quota handling.
		_, err = tx.Exec("UPDATE runs SET quota_reset_id=? WHERE id=?", id, resumed[0].run)
		return err
	})
}
