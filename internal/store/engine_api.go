package store

import (
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"cadora/internal/engine"
)

// ---------- API mode of the built-in engines (T-167) ----------
//
// An engine can run through its model API instead of its subscription CLI: the person sets the API key (and
// optionally the address and model) under Settings → engines, or a space holds the key in its environment.
// API mode is never the default: it is turned on per engine (all its runs) or per task (one task switched
// over when the CLI ran out of quota), and only once a key exists.
//
// API runs use their own engine account, "<engine label> API" (e.g. "Claude Code API"), so the existing limit
// machinery applies to them unchanged: a rate limit, an invalid key or an empty balance is recorded with its
// evidence, explained where the task waits, and can be lifted there; it never blocks the CLI account and the
// CLI's quota never blocks the API.
//
// The key is kept in the config table only. Views report hasKey, never the key; the spec kept with a run has
// it removed (redactSpec); the space gets it in memory with the run.

const engineAPIConfigKey = "engine_api"

const apiLabelSuffix = " API"

// apiLabel is the engine account API runs of key use.
func apiLabel(key string) string { return engineLabel(key) + apiLabelSuffix }

// isAPILabel reports whether an engine account name is an API account.
func isAPILabel(label string) bool {
	for _, k := range engine.APIKeys {
		if label == apiLabel(k) {
			return true
		}
	}
	return false
}

// apiManualPause is how long an API account stays paused for an invalid key or an empty balance: those do
// not fix themselves, so there is no automatic retry. A new key in Settings, or lifting the limit, resumes.
const apiManualPause = 365 * 24 * time.Hour

func apiManualSource(source string) bool { return source == "api_auth" || source == "api_balance" }

func engineAPIsTx(q dbq) map[string]engine.APIConfig {
	var raw string
	out := map[string]engine.APIConfig{}
	if err := q.QueryRow(`SELECT value FROM config WHERE key = ?`, engineAPIConfigKey).Scan(&raw); err == nil {
		json.Unmarshal([]byte(raw), &out)
	}
	return out
}

// apiEnvSpaces lists the spaces that hold key's API key in their environment.
func apiEnvSpaces(q dbq, key string) []string {
	rows, err := q.Query(`SELECT s.name FROM spaces s, json_each(CASE WHEN json_valid(s.detected) THEN s.detected ELSE '{}' END, '$.apiEngines') j WHERE j.value=? ORDER BY s.name`, key)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		out = append(out, n)
	}
	return out
}

// apiConfigured reports whether key can run in API mode somewhere: a key in Settings or on some space.
func apiConfigured(q dbq, key string) bool {
	if !engine.APICapable(key) {
		return false
	}
	if strings.TrimSpace(engineAPIsTx(q)[key].Key) != "" {
		return true
	}
	return len(apiEnvSpaces(q, key)) > 0
}

// runsAPI reports whether a run of engine key goes through the API: the engine is set to API mode, or the
// task was switched over (apiTask).
func runsAPI(q dbq, key string, apiTask bool) bool {
	if !engine.APICapable(key) {
		return false
	}
	return apiTask || engineAPIsTx(q)[key].APIOn()
}

// engineAccount is the engine account a run of key uses: the API account in API mode, the CLI's otherwise.
func engineAccount(q dbq, key string, apiTask bool) string {
	if runsAPI(q, key, apiTask) {
		return apiLabel(key)
	}
	return engineLabel(key)
}

// syncAPIAccounts keeps one space's API accounts in step with where keys are: an account exists while the
// space can reach the API (key in Settings or in its environment) and goes away otherwise. A paused account
// keeps its pause until it ends, like the CLI accounts.
func syncAPIAccounts(tx *sql.Tx, spaceID string, envKeys []string, now int64) error {
	cfg := engineAPIsTx(tx)
	for _, key := range engine.APIKeys {
		label := apiLabel(key)
		if strings.TrimSpace(cfg[key].Key) == "" && !slices.Contains(envKeys, key) {
			if _, err := tx.Exec("DELETE FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, label); err != nil {
				return err
			}
			continue
		}
		if _, err := tx.Exec(`INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,'ok',0)
			ON CONFLICT(space_id,engine) DO UPDATE SET state='ok',limited_until=0,limit_reason='',limit_reset=0,limit_source=''
			WHERE engine_accounts.state!='limited' OR engine_accounts.limited_until<=?`, spaceID, label, now); err != nil {
			return err
		}
	}
	return nil
}

// EngineAPIView is an engine's API mode as the app shows it. The key itself never leaves the server.
type EngineAPIView struct {
	Mode    string `json:"mode"` // cli or api
	HasKey  bool   `json:"hasKey"`
	BaseURL string `json:"baseUrl"`
	Model   string `json:"model"`
	// KeyMasked: the saved key masked (API engine only), so the person can tell which key is saved.
	KeyMasked string `json:"keyMasked,omitempty"`
	// EnvSpaces: spaces that hold the key in their environment (EnvKey).
	EnvSpaces []string `json:"envSpaces"`
	// Ready: API mode can be used (a key in Settings or on some space).
	Ready          bool   `json:"ready"`
	EnvKey         string `json:"envKey,omitempty"`
	DefaultBaseURL string `json:"defaultBaseUrl,omitempty"`
	DefaultModel   string `json:"defaultModel,omitempty"`
	Protocol       string `json:"protocol"`
}

func engineAPIView(q dbq, key string) *EngineAPIView {
	d, ok := engine.APIDefaults(key)
	if !ok {
		return nil
	}
	c := engineAPIsTx(q)[key]
	v := &EngineAPIView{Mode: "cli", HasKey: strings.TrimSpace(c.Key) != "", BaseURL: c.BaseURL, Model: c.Model, EnvSpaces: apiEnvSpaces(q, key),
		EnvKey: d.EnvKey, DefaultBaseURL: d.BaseURL, DefaultModel: d.Model, Protocol: d.Protocol}
	if v.EnvSpaces == nil {
		v.EnvSpaces = []string{}
	}
	v.Ready = v.HasKey || len(v.EnvSpaces) > 0
	if c.APIOn() {
		v.Mode = "api"
	}
	return v
}

// EngineAPIInput changes an engine's API mode. An empty Key keeps the saved one; ClearKey removes it.
type EngineAPIInput struct {
	Mode string `json:"mode"`
	// Protocol: the API engine's interface format, anthropic or openai (OpenAI-compatible).
	Protocol string `json:"protocol"`
	Key      string `json:"key"`
	ClearKey bool   `json:"clearKey"`
	BaseURL  string `json:"baseUrl"`
	Model    string `json:"model"`
}

// ErrAPIKeyMissing is the code of the refusal to use API mode without a key.
const ErrAPIKeyMissing = "API_KEY_MISSING"

func apiKeyMissing(key string) error {
	d, _ := engine.APIDefaults(key)
	return fail(409, ErrAPIKeyMissing, "还没有配置 %s 的 API key，API 模式用不了。到「设置 → 引擎 → %s」填写 API key（或在空间上设置环境变量 %s）后再切换", engineLabel(key), engineLabel(key), d.EnvKey)
}

// SaveEngineAPI stores an engine's API settings. API mode needs a key; a new key resumes the runs that were
// stopped for an invalid key or an empty balance.
func (s *Store) SaveEngineAPI(key string, in EngineAPIInput) (*EngineAPIView, error) {
	if key == engine.APIEngineKey {
		return s.saveAPIEngine(in)
	}
	if !engine.APICapable(key) {
		return nil, fail(400, "INVALID", "%s 没有 API 模式（支持：%s）", key, strings.Join(engine.APIKeys, "、"))
	}
	in.Mode = strings.TrimSpace(in.Mode)
	if in.Mode != "" && in.Mode != "cli" && in.Mode != "api" {
		return nil, fail(400, "INVALID", "mode must be cli or api")
	}
	in.Key, in.BaseURL, in.Model = strings.TrimSpace(in.Key), strings.TrimRight(strings.TrimSpace(in.BaseURL), "/"), strings.TrimSpace(in.Model)
	if in.BaseURL != "" && !strings.HasPrefix(in.BaseURL, "http://") && !strings.HasPrefix(in.BaseURL, "https://") {
		return nil, fail(400, "BAD_URL", "API 地址要以 http:// 或 https:// 开头")
	}
	if len(in.Key) > 500 || len(in.BaseURL) > 500 || len(in.Model) > 200 {
		return nil, fail(400, "INVALID", "too long")
	}
	var view *EngineAPIView
	err := s.write([]string{TopicSpaces, TopicTasks, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		all := engineAPIsTx(tx)
		old := all[key]
		c := engine.APIConfig{Mode: old.Mode, Key: old.Key, BaseURL: in.BaseURL, Model: in.Model}
		if in.Mode != "" {
			c.Mode = in.Mode
		}
		if in.ClearKey {
			c.Key = ""
		}
		newKey := in.Key != "" && in.Key != old.Key
		if in.Key != "" {
			c.Key = in.Key
		}
		if c.Mode == "api" && c.Key == "" && len(apiEnvSpaces(tx, key)) == 0 {
			if in.Mode == "api" {
				return apiKeyMissing(key)
			}
			c.Mode = "cli" // the key went away: back to the subscription CLI
		}
		if c.Mode != "api" {
			c.Mode = ""
		}
		all[key] = c
		if _, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, engineAPIConfigKey, encodeJSON(all)); err != nil {
			return err
		}
		rows, err := tx.Query("SELECT id, detected FROM spaces")
		if err != nil {
			return err
		}
		type sp struct{ id, det string }
		var spaces []sp
		for rows.Next() {
			var x sp
			rows.Scan(&x.id, &x.det)
			spaces = append(spaces, x)
		}
		rows.Close()
		for _, x := range spaces {
			var det Detected
			decodeJSON(x.det, &det)
			if err := syncAPIAccounts(tx, x.id, det.APIEngines, now); err != nil {
				return err
			}
		}
		if newKey || newBase(old, c) {
			// A new key (or address) is the way out of "invalid key" and "no balance": lift those pauses and
			// let the stopped tasks continue.
			if _, err := tx.Exec(`UPDATE engine_accounts SET state='ok',limited_until=0,limit_reason='',limit_reset=0,limit_source='',fails=0
				WHERE engine=? AND state='limited' AND limit_source IN ('api_auth','api_balance')`, apiLabel(key)); err != nil {
				return err
			}
			if err := resumeQuota(tx, now, "", ""); err != nil {
				return err
			}
		}
		view = engineAPIView(tx, key)
		return nil
	})
	return view, err
}

func newBase(old, cur engine.APIConfig) bool { return old.BaseURL != cur.BaseURL }

// apiSpec is the API settings handed to a run of key (with the key, for the space only).
func apiSpec(q dbq, key string) *engine.APIConfig {
	c := engineAPIsTx(q)[key]
	c.Mode = "api"
	return &c
}

// redactSpec is the spec as kept with the run: no API key (CLI API mode and the API engine alike).
func redactSpec(sp RunSpec) RunSpec {
	if sp.Engine.API != nil {
		c := *sp.Engine.API
		c.Key = ""
		sp.Engine.API = &c
	}
	return sp
}

// SetTaskEngineMode switches one task to its engine's model API ("api") or back to the engine's own mode
// (""/"cli"). A task waiting on quota continues right away, in the same branch and working directory: the
// stopped run pushed its progress to the task branch, and the next dev run on that space reuses the directory.
func (s *Store) SetTaskEngineMode(taskID, mode, user string) error {
	if mode == "cli" {
		mode = ""
	}
	if mode != "" && mode != "api" {
		return fail(400, "INVALID", "mode must be api or cli")
	}
	return s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicSpaces, TopicInbox}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		if t.Kind == "parent" {
			return fail(400, "INVALID", "父任务不运行，不用切换引擎模式")
		}
		var engineKey string
		tx.QueryRow("SELECT COALESCE(engine_key,'') FROM bots WHERE id=?", t.BotID).Scan(&engineKey)
		if mode == "api" {
			if !engine.APICapable(engineKey) {
				return fail(400, "INVALID", "%s 的引擎 %s 没有 API 模式（支持：%s）", taskID, firstNonEmpty(engineLabel(engineKey), "未知"), strings.Join(engine.APIKeys, "、"))
			}
			if !apiConfigured(tx, engineKey) {
				return apiKeyMissing(engineKey)
			}
		}
		now := s.now()
		if _, err := tx.Exec("UPDATE tasks SET engine_mode=?, updated=? WHERE id=?", mode, now, taskID); err != nil {
			return err
		}
		text := taskID + " 改回订阅 CLI 跑吧"
		if mode == "api" {
			text = taskID + " 改用 " + apiLabel(engineKey) + " 继续跑吧"
		}
		if err := say(tx, now, t.ProjectID, "user", chatLine{Text: text, TaskID: taskID}); err != nil {
			return err
		}
		if t.State != "parked" || mode != "api" {
			return nil
		}
		// Waiting on quota: continue now, through the API.
		var runID, botID, kind string
		var attempt int
		err = tx.QueryRow(`SELECT r.id, r.bot_id, r.kind, r.attempt FROM runs r WHERE r.task_id=? AND `+quotaWaitingRun+`
			AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid)`, taskID).Scan(&runID, &botID, &kind, &attempt)
		if err == sql.ErrNoRows {
			return nil
		}
		if err != nil {
			return err
		}
		tx.Exec("UPDATE runs SET state='failed', summary=? WHERE id=? AND state='suspended'", "已改用 API 模式继续", runID)
		if err := queueRun(tx, now, taskID, kind, botID, attempt); err != nil {
			return err
		}
		state := "ready"
		if kind == "design" {
			state = "designing"
		}
		if _, err := tx.Exec("UPDATE tasks SET state=?, parked_reason='', updated=? WHERE id=?", state, now, taskID); err != nil {
			return err
		}
		_, err = tx.Exec("UPDATE bots SET status='idle', activity='' WHERE id=? AND status='stuck'", botID)
		return err
	})
}

// apiLimitText is the plain-words cause of an API account's pause, for chat and the task.
func apiLimitText(source string) (why, when string, ok bool) {
	switch source {
	case "api_auth":
		return "API key 无效", "我先停在这里，到「设置 → 引擎」换一个有效的 API key，保存后自动继续", true
	case "api_balance":
		return "API 余额不足", "我先停在这里，充值后到「设置 → 引擎」重新保存 API key 或在这里解除限制即可继续", true
	case "api_rate_limit":
		return "触发了 API 限流", "", true
	}
	return "", "", false
}

func apiSourceText(source string) string {
	switch source {
	case "api_auth":
		return "模型 API 拒绝了 API key（无效或没有权限），不会自动重试"
	case "api_balance":
		return "模型 API 报告账户余额不足，不会自动重试"
	case "api_rate_limit":
		return "模型 API 返回 429 限流"
	}
	return ""
}

// dbq is a *sql.DB or *sql.Tx.
type dbq interface {
	QueryRow(query string, args ...any) *sql.Row
	Query(query string, args ...any) (*sql.Rows, error)
}
