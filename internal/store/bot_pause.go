package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"cadora/internal/engine"
)

// ---------- pauses scoped to the bot that hit them, probed until they lift (T-303) ----------
//
// A quota, sign-in or fail-fast pause is written on the space's engine account (engine_accounts) but
// scoped to the bot whose run hit it (limit_bot): the same engine on the same space keeps running every
// other bot's work. Only when a second bot hits a limit on that account while it is paused is the whole
// account paused (limit_bot=''), since two bots failing points at the account itself.
//
// While paused, the space is asked every ProbeInterval to try the engine with a tiny prompt (the bot's
// engine and model). Usable: the pause is lifted and the waiting tasks go back to the queue at once.
// Still limited: the pause stays, the next probe time moves on and the probe's answer replaces the
// previous one on the account — no new run, chat message or usage row per probe.

const (
	// ProbeInterval is how often a paused engine account is probed.
	ProbeInterval = time.Minute
	// probeLease is how long a probe handed to a space may take before it is handed out again.
	probeLease = 3 * time.Minute
	// probeGrace keeps a pause whose last probe was still limited for a while past its retry time, so the
	// sweep does not lift it between two probes; if the space stops probing it lifts as before.
	probeGrace = 3 * ProbeInterval
)

// FeatureProbe: the space runs engine probes for paused accounts (HelloReply.Probes, POST /probe).
const FeatureProbe = "probe"

// accountOpen is the SQL condition "engine account alias may run work for the bot botExpr": usable, or
// paused for another bot only.
func accountOpen(alias, botExpr string) string {
	return fmt.Sprintf("(%[1]s.state='ok' OR (%[1]s.state='limited' AND %[1]s.limit_bot<>'' AND %[1]s.limit_bot<>%[2]s))", alias, botExpr)
}

// accountBlocks is the SQL condition "engine account alias is paused for the bot botExpr".
func accountBlocks(alias, botExpr string) string {
	return fmt.Sprintf("(%[1]s.state='limited' AND (%[1]s.limit_bot='' OR %[1]s.limit_bot=%[2]s))", alias, botExpr)
}

// clearLimit is the SET list that makes an engine account usable again.
const clearLimit = `state='ok',limited_until=0,utilization=0,limit_reason='',limit_reset=0,limit_source='',limit_bot='',probe_at=0,probe_note='',probes=0`

// limitScope is the bot a new pause on an account applies to: botID, unless the account is already paused
// for another bot (or for everyone), in which case the whole account is paused.
func limitScope(tx *sql.Tx, spaceID, engineName, botID string) string {
	var state, current string
	if tx.QueryRow("SELECT state, limit_bot FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engineName).Scan(&state, &current) != nil {
		return botID
	}
	if state == "limited" && current != botID {
		return ""
	}
	return botID
}

// scopeText says whom a pause applies to, for the reason shown with it.
func scopeText(tx queryer, botID string) string {
	if botID == "" {
		return "整个账号暂停"
	}
	return "只暂停 " + firstNonEmpty(botName(tx, botID), botID) + "，同引擎其他 bot 照常派工"
}

// probeHint adds the probing state to a pause's hint: the next probe and what the last one found.
func (s *Store) probeHint(probeAt int64, note string) string {
	if probeAt <= 0 {
		return ""
	}
	text := "；每 " + fmt.Sprint(int(ProbeInterval.Minutes())) + " 分钟自动探测一次"
	if probeAt > s.now() {
		text += "，下次 " + time.UnixMilli(probeAt).In(s.Now().Location()).Format("15:04")
	}
	if note != "" {
		text += "，" + note
	}
	return text
}

// accountEngineKey maps an engine account's label back to the engine key a space runs.
func accountEngineKey(label string) string {
	if id, ok := apiInstanceIDOfLabel(label); ok {
		return APIInstanceKey(id) // T-266
	}
	for _, k := range engine.BuiltinKeys {
		if engineLabel(k) == label {
			return k
		}
	}
	return label // custom and plugin engines are keyed by their label
}

// EngineProbe asks a space to try an engine for the bot it is paused for.
type EngineProbe struct {
	BotID  string            `json:"botId,omitempty"`
	Engine string            `json:"engine"` // account label, as reported back
	Key    string            `json:"key"`    // engine to run
	Model  string            `json:"model,omitempty"`
	Custom *engine.CustomDef `json:"custom,omitempty"`
}

// ProbeResult is what a probe found. OK: the engine answered. QuotaHit: still out of quota or signed out.
// Neither: inconclusive (network, timeout), the pause stays and the next probe is scheduled.
type ProbeResult struct {
	BotID    string              `json:"botId,omitempty"`
	Engine   string              `json:"engine"`
	OK       bool                `json:"ok"`
	QuotaHit bool                `json:"quotaHit"`
	ResetAt  int64               `json:"resetAt,omitempty"`
	Summary  string              `json:"summary,omitempty"`
	Quota    *engine.QuotaReport `json:"quota,omitempty"`
}

// dueProbes hands spaceID the probes due for its paused engine accounts and leases them. The API engine is
// not probed: its pauses lift when its settings change or its retry time passes.
func dueProbes(tx *sql.Tx, spaceID string, now int64) ([]EngineProbe, error) {
	if !spaceHasFeature(tx, spaceID, FeatureProbe) {
		return nil, nil
	}
	rows, err := tx.Query(`SELECT e.engine, e.limit_bot, coalesce(b.engine_key,''), coalesce(b.fallback_engine,''), coalesce(b.model,'')
		FROM engine_accounts e LEFT JOIN bots b ON b.id=e.limit_bot
		WHERE e.space_id=? AND e.state='limited' AND e.probe_at>0 AND e.probe_at<=? AND e.engine<>? AND e.engine NOT LIKE ?
		ORDER BY e.probe_at, e.engine`, spaceID, now, engine.APIEngineLabel, apiInstanceLabelPrefix+"%")
	if err != nil {
		return nil, err
	}
	var out []EngineProbe
	for rows.Next() {
		var p EngineProbe
		var key, fallback, model string
		if err := rows.Scan(&p.Engine, &p.BotID, &key, &fallback, &model); err != nil {
			rows.Close()
			return nil, err
		}
		p.Key = accountEngineKey(p.Engine)
		if p.BotID != "" && engineLabel(key) == p.Engine {
			p.Model = model // the bot's own model: its limit may be the model's, not the account's
		}
		out = append(out, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, p := range out {
		if !engine.Builtin(p.Key) {
			if d, ok := customEngineTx(tx, p.Key); ok {
				out[i].Custom = &d
			}
		}
		if _, err := tx.Exec("UPDATE engine_accounts SET probe_at=? WHERE space_id=? AND engine=?", now+probeLease.Milliseconds(), spaceID, p.Engine); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// ReportProbe records what a probe on spaceID found. Usable: the pause is lifted and every task waiting
// for it goes back to the queue. Otherwise the pause stays and only its probe fields change.
func (s *Store) ReportProbe(spaceID string, r ProbeResult) error {
	return s.write([]string{TopicSpaces, TopicTasks, TopicBots, TopicInbox, TopicMessages}, func(tx *sql.Tx) error {
		now := s.now()
		var bot, source string
		var until int64
		err := tx.QueryRow("SELECT limit_bot, limit_source, limited_until FROM engine_accounts WHERE space_id=? AND engine=? AND state='limited'", spaceID, r.Engine).
			Scan(&bot, &source, &until)
		if errors.Is(err, sql.ErrNoRows) {
			return nil // lifted meanwhile (reset by hand, or the sweep): nothing to do
		}
		if err != nil {
			return err
		}
		if bot != r.BotID {
			// The pause changed scope while the probe ran: probe again for the current scope.
			_, err := tx.Exec("UPDATE engine_accounts SET probe_at=? WHERE space_id=? AND engine=?", now, spaceID, r.Engine)
			return err
		}
		at := time.UnixMilli(now).In(s.Now().Location()).Format("15:04")
		if r.OK && !r.QuotaHit {
			if _, err := tx.Exec("UPDATE engine_accounts SET "+clearLimit+",fails=0 WHERE space_id=? AND engine=?", spaceID, r.Engine); err != nil {
				return err
			}
			resumed, err := resumeQuota(tx, now, spaceID, r.Engine, fmt.Sprintf("%s 探测到 %s 已恢复，由新的运行接续", at, r.Engine))
			if err != nil {
				return err
			}
			return s.sayRecovered(tx, now, spaceID, r.Engine, bot, resumed)
		}
		note := at + " 探测仍受限"
		if !r.QuotaHit {
			note = at + " 探测没有结论"
		}
		if text := strings.TrimSpace(firstNonEmpty(r.Summary, rawOf(r.Quota))); text != "" {
			note += "（" + truncate(text, 80) + "）"
		}
		reset := false
		if r.QuotaHit && r.ResetAt > now {
			until, reset = r.ResetAt, true
		}
		until = max(until, now+probeGrace.Milliseconds())
		_, err = tx.Exec(`UPDATE engine_accounts SET probe_at=?, probe_note=?, probes=probes+1, limited_until=?,
			limit_reset=CASE WHEN ? THEN 1 ELSE limit_reset END WHERE space_id=? AND engine=?`,
			now+ProbeInterval.Milliseconds(), note, until, reset, spaceID, r.Engine)
		return err
	})
}

func rawOf(q *engine.QuotaReport) string {
	if q == nil {
		return ""
	}
	return firstNonEmpty(q.Raw, q.RawEvent)
}

// sayRecovered: the bot that was paused says in its project groups that it is back and which tasks it
// picks up again (rule chat-message-voice). Nothing is said when nothing was waiting.
func (s *Store) sayRecovered(tx *sql.Tx, now int64, spaceID, engineName, botID string, resumed []resumedRun) error {
	byProject := map[string][]resumedRun{}
	var order []string
	for _, x := range resumed {
		var project string
		if tx.QueryRow("SELECT project_id FROM tasks WHERE id=?", x.task).Scan(&project) != nil {
			continue
		}
		if _, ok := byProject[project]; !ok {
			order = append(order, project)
		}
		byProject[project] = append(byProject[project], x)
	}
	var space string
	tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&space)
	for _, project := range order {
		runs := byProject[project]
		var tasks []string
		speaker := botID
		for _, x := range runs {
			tasks = append(tasks, x.task)
			if speaker == "" {
				speaker = x.bot
			}
		}
		text := fmt.Sprintf("我的 %s 恢复可用了，%s 接着做", engineName, strings.Join(tasks, "、"))
		detail := fmt.Sprintf("判定依据：%s 上的 %s 账号按每 %d 分钟一次的自动探测，在 %s 用一句话试跑成功，已解除暂停",
			firstNonEmpty(space, spaceID), engineName, int(ProbeInterval.Minutes()), time.UnixMilli(now).In(s.Now().Location()).Format("01-02 15:04"))
		if err := say(tx, now, project, botAuthor(speaker), chatLine{Text: text, Detail: detail, TaskID: tasks[0]}); err != nil {
			return err
		}
	}
	return nil
}
