package store

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"strings"
	"time"
)

// Quota usage per bot and engine (T-76). Each finished agent run leaves one quota_usage row with what the
// engine reported: token counts (or "unknown" and why — never a made-up zero), the subscription windows,
// and the evidence when it hit a limit. Statistics are best-effort: a failed write is logged and undone on
// its own, and never fails the run it describes.

// QuotaReadTimeout bounds a usage query; a slow database answers "timed out" instead of hanging the page.
const QuotaReadTimeout = 3 * time.Second

// statsFault, when set (tests), makes statistics writes fail.
var statsFault func(what string) error

// bestEffort runs fn inside a savepoint of tx. If it fails only fn's writes are undone and the error is
// logged: the surrounding write (finishing a run) goes on as if statistics were not there.
func bestEffort(tx *sql.Tx, what string, fn func() error) {
	if _, err := tx.Exec("SAVEPOINT stats"); err != nil {
		log.Printf("统计未记录（%s）：%v", what, err)
		return
	}
	err := fn()
	if err == nil && statsFault != nil {
		err = statsFault(what)
	}
	if err != nil {
		log.Printf("统计未记录（%s），任务照常继续：%v", what, err)
		tx.Exec("ROLLBACK TO stats")
	}
	tx.Exec("RELEASE stats")
}

var builtinEngineLabels = map[string]bool{"Claude Code": true, "Codex": true, "OpenCode": true, "Antigravity": true}

// unknownTokens says why a run's token count is unknown ("" when the engine reported it).
func unknownTokens(engineName string, r RunResult) string {
	if r.Known || r.InputTokens+r.OutputTokens > 0 {
		return ""
	}
	switch {
	case !builtinEngineLabels[engineName]:
		return engineName + " 是自定义或插件引擎，没有返回 token 用量"
	case r.Outcome == "quota":
		return engineName + " 因额度不足提前结束，没有返回 token 用量"
	case r.Outcome == "failed":
		return engineName + " 没跑完就结束了，没有返回 token 用量"
	}
	return engineName + " 这次没有返回 token 用量"
}

// recordQuotaUsage books one finished run against its bot, engine and account (the engine's login on spaceID).
func recordQuotaUsage(tx *sql.Tx, now int64, projectID, botID, spaceID, runID, engineName string, r RunResult) error {
	if engineName == "脚本" || engineName == "" {
		return nil // runs a command, no model and no quota
	}
	why := unknownTokens(engineName, r)
	windows := "[]"
	if len(r.Windows) > 0 {
		windows = encodeJSON(r.Windows)
	}
	_, err := tx.Exec(`INSERT INTO quota_usage(project_id,bot_id,engine,space_id,run_id,at,tokens_known,tokens_in,tokens_out,tokens_cached,unknown_reason,windows)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, projectID, botID, engineName, spaceID, runID, now, why == "", r.InputTokens, r.OutputTokens, r.CachedTokens, why, windows)
	return err
}

// limitOrigin: the engine said so (a structured rate-limit event or HTTP 429), or cadora judged it
// (matching words in an error, a custom flag, quick failures in a row).
func limitOrigin(kind string) string {
	switch kind {
	case "rate_limit_event", "429", "engine":
		return "engine"
	}
	return "local"
}

// noteLimit adds a limit's evidence to the run's usage row.
func (r limitRecord) noteLimit(tx *sql.Tx) error {
	raw := r.Raw
	if r.RawEvent != "" {
		raw = strings.TrimSpace(r.RawEvent + "\n" + r.Raw)
	}
	_, err := tx.Exec(`UPDATE quota_usage SET limited=1, limit_source=?, limit_kind=?, limit_detail=?, limit_raw=?, account=?, reset_at=? WHERE run_id=?`,
		limitOrigin(r.Source), r.Source, r.reason(), truncate(raw, 4000), r.Account, max(r.ResetAt, 0), r.RunID)
	return err
}

// ---------- reading ----------

type QuotaWindowView struct {
	Key   string `json:"key"` // 5h, 24h, 7d
	Label string `json:"label"`
	Start int64  `json:"start"`
	End   int64  `json:"end"`
}

var quotaWindows = map[string]struct {
	label string
	d     time.Duration
}{
	"5h":  {"近 5 小时", 5 * time.Hour},
	"24h": {"近 24 小时", 24 * time.Hour},
	"7d":  {"近 7 天", 7 * 24 * time.Hour},
}

func (s *Store) quotaWindow(key string) QuotaWindowView {
	w, ok := quotaWindows[key]
	if !ok {
		key, w = "5h", quotaWindows["5h"]
	}
	now := s.now()
	return QuotaWindowView{Key: key, Label: w.label, Start: now - w.d.Milliseconds(), End: now}
}

// TokenTotals sums the runs whose tokens the engine reported; runs it did not report are counted apart
// (UnknownRuns, with the latest reason), never as zero.
type TokenTotals struct {
	Runs          int    `json:"runs"`
	KnownRuns     int    `json:"knownRuns"`
	UnknownRuns   int    `json:"unknownRuns"`
	Input         int64  `json:"input"`
	Output        int64  `json:"output"`
	Cached        int64  `json:"cached"`
	UnknownReason string `json:"unknownReason,omitempty"`
}

type BotShare struct {
	BotID     string `json:"botId"`
	Name      string `json:"name"`
	ProjectID string `json:"projectId"`
	Deleted   bool   `json:"deleted,omitempty"`
	TokenTotals
}

// AccountQuota is one engine login on one space, as the engine last reported it, and who used it.
type AccountQuota struct {
	SpaceID   string `json:"spaceId"`
	SpaceName string `json:"spaceName"`
	Engine    string `json:"engine"`
	Account   string `json:"account,omitempty"` // the engine's own account name, when it reported one
	// State: limited (paused now), ok (the engine reported its windows), unknown (it never did; see Reason).
	State        string             `json:"state"`
	Reason       string             `json:"reason,omitempty"`
	Windows      []QuotaWindowState `json:"windows"`
	CheckedAt    int64              `json:"checkedAt,omitempty"` // when the engine last reported its windows
	LimitedUntil int64              `json:"limitedUntil,omitempty"`
	LimitReason  string             `json:"limitReason,omitempty"`
	LocalPause   bool               `json:"localPause,omitempty"`
	LimitSource  string             `json:"limitSource,omitempty"` // engine or local
	Total        TokenTotals        `json:"total"`
	Bots         []BotShare         `json:"bots"`
}

type QuotaWindowState struct {
	Name        string   `json:"name"`
	Utilization *float64 `json:"utilization"` // 0..1; nil: the engine named the window but gave no figure
	Status      string   `json:"status,omitempty"`
	ResetAt     int64    `json:"resetAt,omitempty"`
}

// LimitEvent is one time a run hit a limit, with the evidence as it came.
type LimitEvent struct {
	RunID     string `json:"runId"`
	At        int64  `json:"at"`
	Engine    string `json:"engine"`
	SpaceName string `json:"spaceName"`
	Source    string `json:"source"` // engine or local
	Kind      string `json:"kind"`
	Detail    string `json:"detail"`
	Raw       string `json:"raw"`
	ResetAt   int64  `json:"resetAt,omitempty"`
}

type BotQuota struct {
	BotID    string          `json:"botId"`
	Engine   string          `json:"engine"`
	Window   QuotaWindowView `json:"window"`
	Usage    TokenTotals     `json:"usage"`
	Accounts []AccountQuota  `json:"accounts"`
	Limits   []LimitEvent    `json:"limits"`
	// NoQuota: the engine runs commands (script) and has no model quota.
	NoQuota bool `json:"noQuota,omitempty"`
}

type ProjectQuota struct {
	Window   QuotaWindowView `json:"window"`
	Accounts []AccountQuota  `json:"accounts"`
}

func quotaErr(err error) error {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return fail(504, "TIMEOUT", "用量查询超时，任务运行不受影响，请稍后重试")
	}
	return err
}

// BotQuota is a bot's usage on its current engine over a window, per account it ran on.
func (s *Store) BotQuota(ctx context.Context, botID, window string) (*BotQuota, error) {
	ctx, cancel := context.WithTimeout(ctx, QuotaReadTimeout)
	defer cancel()
	b, err := s.Bot(botID)
	if err != nil {
		return nil, err
	}
	out := &BotQuota{BotID: b.ID, Engine: b.Engine, Window: s.quotaWindow(window), Accounts: []AccountQuota{}, Limits: []LimitEvent{}}
	if b.Engine == "脚本" {
		out.NoQuota = true
		return out, nil
	}
	w := out.Window
	if out.Usage, err = s.tokenTotals(ctx, "bot_id=? AND engine=?", w, b.ID, b.Engine); err != nil {
		return nil, quotaErr(err)
	}
	// Its accounts: where it ran in the window, else where it could run (its space, or the project's).
	spaces, err := s.column(ctx, "SELECT DISTINCT space_id FROM quota_usage WHERE bot_id=? AND engine=? AND at BETWEEN ? AND ? ORDER BY space_id", b.ID, b.Engine, w.Start, w.End)
	if err != nil {
		return nil, quotaErr(err)
	}
	if len(spaces) == 0 {
		q, args := "SELECT e.space_id FROM engine_accounts e JOIN space_assignments a ON a.space_id=e.space_id WHERE a.project_id=? AND e.engine=? ORDER BY e.rowid", []any{b.ProjectID, b.Engine}
		if b.SpaceID != "" {
			q, args = "SELECT space_id FROM engine_accounts WHERE space_id=? AND engine=?", []any{b.SpaceID, b.Engine}
		}
		if spaces, err = s.column(ctx, q, args...); err != nil {
			return nil, quotaErr(err)
		}
	}
	for _, sp := range spaces {
		a, err := s.accountQuota(ctx, sp, b.Engine, w)
		if err != nil {
			return nil, quotaErr(err)
		}
		out.Accounts = append(out.Accounts, a)
	}
	rows, err := s.db.QueryContext(ctx, `SELECT q.run_id,q.at,q.engine,coalesce(sp.name,q.space_id),q.limit_source,q.limit_kind,q.limit_detail,q.limit_raw,q.reset_at
		FROM quota_usage q LEFT JOIN spaces sp ON sp.id=q.space_id WHERE q.bot_id=? AND q.limited=1 AND q.at BETWEEN ? AND ? ORDER BY q.at DESC LIMIT 10`, b.ID, w.Start, w.End)
	if err != nil {
		return nil, quotaErr(err)
	}
	defer rows.Close()
	for rows.Next() {
		var e LimitEvent
		if err := rows.Scan(&e.RunID, &e.At, &e.Engine, &e.SpaceName, &e.Source, &e.Kind, &e.Detail, &e.Raw, &e.ResetAt); err != nil {
			return nil, quotaErr(err)
		}
		out.Limits = append(out.Limits, e)
	}
	return out, quotaErr(rows.Err())
}

// ProjectQuota lists the accounts a project's bots use, each split by bot.
func (s *Store) ProjectQuota(ctx context.Context, projectID, window string) (*ProjectQuota, error) {
	ctx, cancel := context.WithTimeout(ctx, QuotaReadTimeout)
	defer cancel()
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	out := &ProjectQuota{Window: s.quotaWindow(window), Accounts: []AccountQuota{}}
	w := out.Window
	rows, err := s.db.QueryContext(ctx, `SELECT space_id, engine FROM (
		SELECT space_id, engine, MIN(at) o FROM quota_usage WHERE project_id=? AND at BETWEEN ? AND ? GROUP BY space_id, engine
		UNION ALL
		SELECT e.space_id, e.engine, 1e18 FROM engine_accounts e JOIN space_assignments a ON a.space_id=e.space_id
		WHERE a.project_id=? AND e.engine IN (SELECT engine FROM bots WHERE project_id=? AND deleted=0 AND role<>'pm' AND engine<>'脚本')
	) GROUP BY space_id, engine ORDER BY MIN(o), space_id, engine`, projectID, w.Start, w.End, projectID, projectID)
	if err != nil {
		return nil, quotaErr(err)
	}
	type key struct{ space, engine string }
	var keys []key
	for rows.Next() {
		var k key
		if err := rows.Scan(&k.space, &k.engine); err != nil {
			rows.Close()
			return nil, quotaErr(err)
		}
		keys = append(keys, k)
	}
	rows.Close()
	for _, k := range keys {
		a, err := s.accountQuota(ctx, k.space, k.engine, w)
		if err != nil {
			return nil, quotaErr(err)
		}
		out.Accounts = append(out.Accounts, a)
	}
	return out, nil
}

func (s *Store) column(ctx context.Context, q string, args ...any) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

const totalsCols = `COUNT(*), COALESCE(SUM(tokens_known),0), COALESCE(SUM(tokens_in) FILTER (WHERE tokens_known=1),0),
	COALESCE(SUM(tokens_out) FILTER (WHERE tokens_known=1),0), COALESCE(SUM(tokens_cached) FILTER (WHERE tokens_known=1),0)`

func (s *Store) tokenTotals(ctx context.Context, where string, w QuotaWindowView, args ...any) (TokenTotals, error) {
	var t TokenTotals
	args = append(args, w.Start, w.End)
	err := s.db.QueryRowContext(ctx, "SELECT "+totalsCols+" FROM quota_usage WHERE "+where+" AND at BETWEEN ? AND ?", args...).
		Scan(&t.Runs, &t.KnownRuns, &t.Input, &t.Output, &t.Cached)
	if err != nil {
		return t, err
	}
	t.UnknownRuns = t.Runs - t.KnownRuns
	if t.UnknownRuns > 0 {
		err = s.db.QueryRowContext(ctx, "SELECT unknown_reason FROM quota_usage WHERE "+where+" AND at BETWEEN ? AND ? AND tokens_known=0 ORDER BY at DESC LIMIT 1", args...).Scan(&t.UnknownReason)
	}
	return t, err
}

func (s *Store) accountQuota(ctx context.Context, spaceID, engineName string, w QuotaWindowView) (AccountQuota, error) {
	a := AccountQuota{SpaceID: spaceID, SpaceName: spaceID, Engine: engineName, State: "unknown", Windows: []QuotaWindowState{}, Bots: []BotShare{}}
	s.db.QueryRowContext(ctx, "SELECT name FROM spaces WHERE id=?", spaceID).Scan(&a.SpaceName)
	var state string
	err := s.db.QueryRowContext(ctx, "SELECT state, limited_until, limit_reason, limit_source FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engineName).
		Scan(&state, &a.LimitedUntil, &a.LimitReason, &a.LimitSource)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return a, err
	}
	if state != "limited" {
		a.LimitedUntil, a.LimitReason, a.LimitSource = 0, "", ""
	} else {
		a.LocalPause = a.LimitSource == "quick_failure"
		a.LimitSource = limitOrigin(a.LimitSource)
	}
	// The latest windows the engine reported for this account, even before the window: with when.
	var windows string
	err = s.db.QueryRowContext(ctx, "SELECT windows, at FROM quota_usage WHERE space_id=? AND engine=? AND windows<>'[]' ORDER BY at DESC LIMIT 1", spaceID, engineName).Scan(&windows, &a.CheckedAt)
	switch {
	case err == nil:
		decodeJSON(windows, &a.Windows)
		a.State = "ok"
	case errors.Is(err, sql.ErrNoRows):
		if engineName == "Claude Code" {
			a.Reason = "Claude Code 还没在这个账号上报告过额度窗口（没跑过，或运行在报告前就结束了）"
		} else {
			a.Reason = engineName + " 不返回订阅额度余量，只能看 token 消耗"
		}
	default:
		return a, err
	}
	s.db.QueryRowContext(ctx, "SELECT account FROM quota_usage WHERE space_id=? AND engine=? AND account<>'' ORDER BY at DESC LIMIT 1", spaceID, engineName).Scan(&a.Account)
	if state == "limited" {
		a.State = "limited"
	}
	if a.Total, err = s.tokenTotals(ctx, "space_id=? AND engine=?", w, spaceID, engineName); err != nil {
		return a, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT q.bot_id, coalesce(b.name,q.bot_id), coalesce(b.project_id,q.project_id), coalesce(b.deleted,0), `+totalsCols+`
		FROM quota_usage q LEFT JOIN bots b ON b.id=q.bot_id
		WHERE q.space_id=? AND q.engine=? AND q.at BETWEEN ? AND ? GROUP BY q.bot_id
		ORDER BY COALESCE(SUM(q.tokens_in+q.tokens_out) FILTER (WHERE q.tokens_known=1),0) DESC, q.bot_id`, spaceID, engineName, w.Start, w.End)
	if err != nil {
		return a, err
	}
	for rows.Next() {
		var b BotShare
		if err := rows.Scan(&b.BotID, &b.Name, &b.ProjectID, &b.Deleted, &b.Runs, &b.KnownRuns, &b.Input, &b.Output, &b.Cached); err != nil {
			rows.Close()
			return a, err
		}
		b.UnknownRuns = b.Runs - b.KnownRuns
		a.Bots = append(a.Bots, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return a, err
	}
	for i := range a.Bots {
		b := &a.Bots[i]
		if b.UnknownRuns > 0 {
			s.db.QueryRowContext(ctx, "SELECT unknown_reason FROM quota_usage WHERE space_id=? AND engine=? AND bot_id=? AND tokens_known=0 AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 1",
				spaceID, engineName, b.BotID, w.Start, w.End).Scan(&b.UnknownReason)
		}
	}
	return a, ctx.Err()
}
