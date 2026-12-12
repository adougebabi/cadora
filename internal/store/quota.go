package store

import (
	"database/sql"
	"fmt"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
)

type limitRecord struct {
	engine.QuotaReport
	RunID     string `json:"runId"`
	SpaceID   string `json:"spaceId"`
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
	source := "引擎报告额度用尽"
	switch r.Source {
	case "text":
		source = "引擎报错匹配限额关键词"
	case "custom":
		source = "引擎报错匹配自定义限额标志"
	case "429":
		source = "引擎返回 429 限流"
	case "rate_limit_event":
		source = "引擎报告窗口受限"
	}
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

func (r limitRecord) save(tx *sql.Tx) error {
	if _, err := tx.Exec("UPDATE runs SET limit_record=? WHERE id=?", encodeJSON(r), r.RunID); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE engine_accounts SET state='limited', limited_until=?, limit_reason=?, limit_reset=?, limit_source=? WHERE space_id=? AND engine=?`, r.RetryAt, r.reason(), r.ResetAt > r.CheckedAt, r.Source, r.SpaceID, r.Engine); err != nil {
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
	at := time.UnixMilli(until).In(s.Now().Location()).Format("01-02 15:04 MST")
	if reset {
		return reason + "，预计 " + at + " 重置后重试"
	}
	return reason + "，" + at + " 后重试"
}

// A parked task may outlive the original pause or another run may extend it.
func (s *Store) refreshSuspension(t *model.Task) {
	if t.State != "parked" {
		return
	}
	var name, reason string
	var until int64
	var reset bool
	err := s.db.QueryRow(`SELECT r.engine,coalesce(e.limit_reason,''),coalesce(e.limited_until,0),coalesce(e.limit_reset,0)
 FROM runs r LEFT JOIN engine_accounts e ON e.space_id=r.space_id AND e.engine=r.engine AND e.state='limited'
 WHERE r.task_id=? AND r.state='suspended' AND NOT EXISTS(SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid)`, t.ID).Scan(&name, &reason, &until, &reset)
	if err == nil {
		t.ParkedReason = name + " " + s.limitHint(reason, until, reset) + "，可用后自动续跑"
	}
}
