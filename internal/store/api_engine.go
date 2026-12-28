package store

import (
	"database/sql"
	"strings"
	"unicode/utf8"

	"cadora/internal/engine"
	"cadora/internal/model"
)

// ---------- the API engine (T-216) ----------
//
// The API engine is the fourth built-in engine, next to Claude Code, Codex and Antigravity (not a mode of
// one of them). It calls a model API directly: the interface format (Anthropic or OpenAI-compatible), base
// URL, API key and model are saved once under Settings → engines → API 引擎, in the api_engine table.
//
// Its limits are kept like every engine's, in engine_accounts under its own name (engine.APIEngineLabel): a
// rate limit, an invalid key or an empty balance is recorded there with its evidence, shown where the task
// waits, and can be lifted there (ResetQuota). It never touches the CLI engines' accounts.
//
// The key stays in the api_engine table and in the spec handed to the space in memory. Views report hasKey
// and a masked form; the spec kept with the run has it removed (redactSpec).

// apiEngineConfig is the API engine's saved settings, with the key.
func apiEngineConfig(q dbq) engine.APIConfig {
	var c engine.APIConfig
	err := q.QueryRow(`SELECT protocol, base_url, api_key, model FROM api_engine WHERE id=1`).Scan(&c.Protocol, &c.BaseURL, &c.Key, &c.Model)
	if err != nil {
		c = engine.APIConfig{}
	}
	if c.Protocol = engine.NormalizeProtocol(c.Protocol); c.Protocol == "" {
		c.Protocol = "anthropic"
	}
	return c
}

// apiEngineReady reports whether the API engine can run: every setting is filled in.
func apiEngineReady(c engine.APIConfig) bool {
	return len(engine.APIEngineMissing(c)) == 0
}

// apiEngineMissing lists the API engine settings still missing when key is the API engine (nil otherwise).
func apiEngineMissing(q dbq, key string) []string {
	if id, ok := apiInstanceIDOf(key); ok {
		if r, err := dispatchAPIInstanceByID(q, id); err == nil {
			return engine.APIEngineMissing(r.config())
		}
		return nil
	}
	if key != engine.APIEngineKey {
		return nil
	}
	if rows := dispatchAPIInstanceRows(q); len(rows) > 0 {
		// T-266: the plain API engine is set up when one switched-on instance is. Otherwise what the first
		// switched-on one lacks (none switched on is reported as such, see apiNoInstance).
		var first []string
		for _, r := range rows {
			if !r.enabled {
				continue
			}
			m := engine.APIEngineMissing(r.config())
			if len(m) == 0 {
				return nil
			}
			if first == nil {
				first = m
			}
		}
		return first
	}
	return engine.APIEngineMissing(apiEngineConfig(q))
}

// apiNoInstance: there are API engine instances but every one is switched off.
func apiNoInstance(q dbq, key string) bool {
	if key != engine.APIEngineKey {
		return false
	}
	rows := dispatchAPIInstanceRows(q)
	for _, r := range rows {
		if r.enabled {
			return false
		}
	}
	return len(rows) > 0
}

// Check inside the bot write transaction in case settings changed since the picker opened.
func validateBotEngine(tx *sql.Tx, key string) error {
	if _, ok := apiInstanceIDOf(key); ok || strings.HasPrefix(key, APIInstanceKeyPrefix) {
		return validateAPIInstanceKey(tx, key)
	}
	if missing := apiEngineMissing(tx, key); len(missing) > 0 {
		return fail(400, "INVALID", "API 引擎尚未配置完整（缺 %s），请前往「设置 → 引擎 → API 引擎」补全", strings.Join(missing, "、"))
	}
	return nil
}

// maskKey shows that a key is saved without revealing it: at most its last four characters, and only for
// keys long enough that those say nothing useful.
func maskKey(key string) string {
	key = strings.TrimSpace(key)
	if key == "" {
		return ""
	}
	if utf8.RuneCountInString(key) < 16 {
		return "••••"
	}
	r := []rune(key)
	return "••••" + string(r[len(r)-4:])
}

// apiEngineView is the API engine's settings as the app shows them. The key itself never leaves the server.
func apiEngineView(q dbq) *EngineAPIView {
	c := apiEngineConfig(q)
	v := &EngineAPIView{Protocol: c.Protocol, BaseURL: c.BaseURL, Model: c.Model, HasKey: strings.TrimSpace(c.Key) != "",
		KeyMasked: maskKey(c.Key)}
	v.Ready = apiEngineReady(c)
	return v
}

// apiEngineSpec is the API engine's settings handed to one run (with the key, for the space only). The API
// engine is an engine of its own: no mode switch is set or read for it.
func apiEngineSpec(q dbq) *engine.APIConfig {
	c := apiEngineConfig(q)
	return &c
}

// apiEngineState is the state of a space's API engine account when it is not paused: ok when the space
// declares the API engine (Detected.Engines) and the settings are complete, missing otherwise.
func apiEngineState(q dbq, det Detected) string {
	if contains(det.Engines, engine.APIEngineKey) && apiEngineReady(apiEngineConfig(q)) {
		return "ok"
	}
	return "missing"
}

// refreshAPIEngineAccounts brings every space's API engine account in step with the settings. A paused
// account keeps its pause until it ends or is lifted, like the CLI accounts.
func refreshAPIEngineAccounts(tx *sql.Tx, now int64) error {
	rows, err := tx.Query("SELECT id, detected FROM spaces")
	if err != nil {
		return err
	}
	type sp struct{ id, det string }
	var spaces []sp
	for rows.Next() {
		var x sp
		if err := rows.Scan(&x.id, &x.det); err != nil {
			rows.Close()
			return err
		}
		spaces = append(spaces, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, x := range spaces {
		var det Detected
		decodeJSON(x.det, &det)
		if _, err := tx.Exec(`INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,?,0)
			ON CONFLICT(space_id,engine) DO UPDATE SET state=excluded.state,limited_until=0,limit_reason='',limit_reset=0,limit_source=''
			WHERE engine_accounts.state!='limited' OR engine_accounts.limited_until<=?`,
			x.id, engine.APIEngineLabel, apiEngineState(tx, det), now); err != nil {
			return err
		}
		if err := syncAPIInstanceAccounts(tx, x.id, det, now); err != nil {
			return err
		}
	}
	return nil
}

// saveAPIEngine stores the API engine's settings (PUT /engines/api/api). An empty Key keeps the saved one;
// ClearKey removes it. A new key or base URL is the way out of "invalid key" and "no balance": those pauses of
// the API engine account are lifted and the tasks waiting on them continue.
func (s *Store) saveAPIEngine(in EngineAPIInput) (*EngineAPIView, error) {
	protocol := engine.NormalizeProtocol(in.Protocol)
	if protocol == "" {
		return nil, fail(400, "INVALID", "接口格式只能是 anthropic 或 openai（OpenAI 兼容）")
	}
	in.Key, in.BaseURL, in.Model = strings.TrimSpace(in.Key), strings.TrimRight(strings.TrimSpace(in.BaseURL), "/"), strings.TrimSpace(in.Model)
	if in.BaseURL != "" && !strings.HasPrefix(in.BaseURL, "http://") && !strings.HasPrefix(in.BaseURL, "https://") {
		return nil, fail(400, "BAD_URL", "Base URL 要以 http:// 或 https:// 开头")
	}
	if len(in.Key) > 500 || len(in.BaseURL) > 500 || len(in.Model) > 200 {
		return nil, fail(400, "INVALID", "too long")
	}
	var view *EngineAPIView
	err := s.write([]string{TopicSpaces, TopicTasks, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		old := apiEngineConfig(tx)
		key := old.Key
		if in.ClearKey {
			key = ""
		}
		if in.Key != "" {
			key = in.Key
		}
		if _, err := tx.Exec(`INSERT INTO api_engine(id,protocol,base_url,api_key,model,updated) VALUES(1,?,?,?,?,?)
			ON CONFLICT(id) DO UPDATE SET protocol=excluded.protocol,base_url=excluded.base_url,api_key=excluded.api_key,
				model=excluded.model,updated=excluded.updated`, protocol, in.BaseURL, key, in.Model, now); err != nil {
			return err
		}
		// T-266: dispatch reads the instances. Instance 1 is the single API engine carried over (T-264), so
		// these settings stay the ones that run.
		if _, err := tx.Exec(`UPDATE api_engine_instances SET protocol=?,base_url=?,api_key=?,model=?,updated=? WHERE id=1`,
			protocol, in.BaseURL, key, in.Model, now); err != nil {
			return err
		}
		if err := refreshAPIEngineAccounts(tx, now); err != nil {
			return err
		}
		if (key != "" && key != old.Key) || in.BaseURL != old.BaseURL {
			if _, err := tx.Exec(`UPDATE engine_accounts SET `+clearLimit+`,fails=0
				WHERE engine IN (?,?) AND state='limited' AND limit_source IN ('api_auth','api_balance')`, engine.APIEngineLabel, apiInstanceLabel(1)); err != nil {
				return err
			}
			if err := refreshAPIEngineAccounts(tx, now); err != nil { // settings may still be incomplete
				return err
			}
			if _, err := resumeQuota(tx, now, "", "", ""); err != nil {
				return err
			}
		}
		view = apiEngineView(tx)
		return nil
	})
	return view, err
}

// fillAPIEngine marks a task that runs on the API engine (EngineKey) and, when it is parked by the API
// engine, why (EngineFailure): from the stop the last run recorded (its engineFailure, or the source of the
// limit it hit), so the task page shows the cause and the way out (settings, lift the limit, retry).
func (s DBReader) fillAPIEngine(t *model.Task) {
	var key string
	s.scan("SELECT COALESCE(engine_key,'') FROM bots WHERE id=?", []any{t.BotID}, &key)
	var runEngine, failure, source string
	if t.State == "parked" {
		s.scan(`SELECT engine, COALESCE(json_extract(NULLIF(result,''),'$.engineFailure'),''), COALESCE(json_extract(NULLIF(result,''),'$.quota.source'),'')
			FROM runs WHERE task_id=? AND state IN ('failed','suspended') ORDER BY rowid DESC LIMIT 1`, []any{t.ID}, &runEngine, &failure, &source)
	}
	inst := readTaskAPIInstance(s.scan, t.ID)
	if inst > 0 {
		// T-266: the instance the task is pinned to, for the task page and the reassign picker.
		t.APIInstanceID = inst
		if r, err := scanAPIInstance(s.row("SELECT "+apiInstanceCols+" FROM api_engine_instances WHERE id=?", inst)); err == nil {
			t.APIInstance = r.name
		}
	}
	if !isAPIKey(key) && !isAPILabel(runEngine) {
		return
	}
	t.EngineKey = engine.APIEngineKey
	if t.EngineFailure != "" || !isAPILabel(runEngine) {
		return
	}
	if failure == "" {
		failure = map[string]string{"api_auth": engine.FailureAuth, "api_balance": engine.FailureBalance, "api_rate_limit": engine.FailureRate}[source]
	}
	t.EngineFailure = failure
}
