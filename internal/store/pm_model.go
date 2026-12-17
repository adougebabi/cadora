package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/url"
	"strconv"
	"strings"

	"cadora/internal/engine"
)

// PM's chat model is an API engine instance, picked on the PM bot like any bot's engine. PM is not special
// beyond that it can only use API engine instances: it needs chat with tool calls, not a coding CLI.

// ChatModel is an API engine instance as a chat model: everything needed to call it, and whether it can be.
type ChatModel struct {
	Key, Name string
	Enabled   bool
	Missing   []string // settings not filled in, in the settings page's words (empty: ready)
	Protocol  string
	BaseURL   string
	APIKey    string
	Model     string
	PriceIn   float64
	PriceOut  float64
	Vision    bool
	Thinking  bool
}

// ChatModelByKey returns the instance an engine key ("api:3") names.
func (s *Store) ChatModelByKey(key string) (*ChatModel, error) {
	id, ok := apiInstanceIDOf(key)
	if !ok {
		return nil, fail(400, "INVALID", "%s 不是 API 引擎实例", key)
	}
	r, err := apiInstanceByID(s.db, id)
	if err != nil {
		return nil, err
	}
	return &ChatModel{Key: key, Name: r.name, Enabled: r.enabled, Missing: engine.APIEngineMissing(r.config()), Protocol: r.protocol,
		BaseURL: r.base, APIKey: r.key, Model: r.m, PriceIn: r.priceIn, PriceOut: r.priceOut, Vision: r.vision, Thinking: r.thinking}, nil
}

// PMEngines returns the engine and fallback engine of the project's PM bot ("" when none chosen).
func (s *Store) PMEngines(projectID string) (primary, fallback string, err error) {
	err = s.db.QueryRow(`SELECT engine_key, fallback_engine FROM bots WHERE project_id=? AND role='pm' AND deleted=0 ORDER BY position LIMIT 1`,
		projectID).Scan(&primary, &fallback)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	return primary, fallback, err
}

// HasAPIInstances reports whether any API engine instance exists (none: PM falls back to the rule-based mock).
func (s *Store) HasAPIInstances() bool { return hasAPIInstances(s.db) }

// pmEngineAllowed refuses anything but an API engine instance as a PM bot's engine or fallback.
func pmEngineAllowed(role string, primary, fallback *string) error {
	if role != "pm" {
		return nil
	}
	if primary != nil && !strings.HasPrefix(*primary, APIInstanceKeyPrefix) {
		return fail(400, "PM_NEEDS_API", "PM 只能用 API 引擎实例（它要对话和调用工具，不能跑命令行引擎）")
	}
	if fallback != nil && *fallback != "" && !strings.HasPrefix(*fallback, APIInstanceKeyPrefix) {
		return fail(400, "PM_NEEDS_API", "PM 的备用引擎也只能是 API 引擎实例")
	}
	return nil
}

// defaultPMEngine is the engine a new project's PM starts with: the instance most PMs use, else the first
// instance that is switched on and set up, else none.
func defaultPMEngine(tx *sql.Tx) string {
	var key string
	err := tx.QueryRow(`SELECT b.engine_key FROM bots b JOIN api_engine_instances i ON b.engine_key = 'api:' || i.id
		WHERE b.role='pm' AND b.deleted=0 AND i.enabled=1 GROUP BY b.engine_key ORDER BY COUNT(*) DESC, MIN(i.id) LIMIT 1`).Scan(&key)
	if err == nil {
		return key
	}
	rows, err := tx.Query(`SELECT ` + apiInstanceCols + ` FROM api_engine_instances WHERE enabled=1 ORDER BY id`)
	if err != nil {
		return ""
	}
	defer rows.Close()
	for rows.Next() {
		if r, err := scanAPIInstance(rows); err == nil && r.runnable() {
			return APIInstanceKey(r.id)
		}
	}
	return ""
}

func engineLabelOrEmpty(key string) string {
	if key == "" {
		return ""
	}
	return engineLabel(key)
}

// SaveAssistEngine sets the helper model (summaries, failure explanations) to an API engine instance, or ""
// to let each project's PM model do that work.
func (s *Store) SaveAssistEngine(key string) (AssistConfig, error) {
	cfg, err := s.AssistConfig()
	if err != nil {
		return cfg, err
	}
	key = strings.TrimSpace(key)
	if key != "" {
		if _, ok := apiInstanceIDOf(key); !ok {
			return cfg, fail(400, "INVALID", "辅助模型只能选 API 引擎实例")
		}
		if _, err := s.ChatModelByKey(key); err != nil {
			return cfg, err
		}
	}
	cfg.Engine = key
	raw, _ := json.Marshal(cfg)
	return cfg, s.write([]string{"config"}, func(tx *sql.Tx) error {
		_, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, assistKey, string(raw))
		return err
	})
}

const chatModelsMigratedKey = "chat_models_migrated"

// MigrateChatModels moves the old「设置 → 模型」into API engine instances (once): PM's model becomes an
// instance (or reuses one with the same address, key and model) and every PM bot uses it; a helper model set
// there becomes an instance too. On every start it also clears PM engines that are not API instances (the old
// app let people pick a CLI engine for PM, which never did anything). The old settings stay saved.
func (s *Store) MigrateChatModels() error {
	pm, _, err := s.ProviderConfig()
	if err != nil {
		return err
	}
	as, err := s.AssistConfig()
	if err != nil {
		return err
	}
	var done string
	s.db.QueryRow(`SELECT value FROM config WHERE key=?`, chatModelsMigratedKey).Scan(&done)
	var created []string
	err = s.write([]string{TopicBots, TopicSpaces, "config"}, func(tx *sql.Tx) error {
		now := s.now()
		if done == "" && pm.Complete() {
			key, isNew, err := instanceFor(tx, pm, "", now)
			if err != nil {
				return err
			}
			if isNew {
				created = append(created, key)
			}
			if _, err := tx.Exec(`UPDATE bots SET engine_key=?, engine=?, tiers='{}' WHERE role='pm' AND deleted=0 AND engine_key NOT LIKE 'api:%'`,
				key, engineLabel(key)); err != nil {
				return err
			}
			if cfg, ok := as.Resolve(pm); ok && as.Engine == "" {
				akey, isNew, err := instanceFor(tx, cfg, "辅助", now)
				if err != nil {
					return err
				}
				if isNew {
					created = append(created, akey)
				}
				as.Engine = akey
				raw, _ := json.Marshal(as)
				if _, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, assistKey, string(raw)); err != nil {
					return err
				}
			}
			if _, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value`, chatModelsMigratedKey); err != nil {
				return err
			}
			if err := refreshAPIEngineAccounts(tx, now); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE bots SET engine_key='', engine='', tiers='{}' WHERE role='pm' AND deleted=0 AND engine_key NOT LIKE 'api:%' AND (engine_key!='' OR engine!='')`); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE bots SET fallback_engine='' WHERE role='pm' AND deleted=0 AND fallback_engine!='' AND fallback_engine NOT LIKE 'api:%'`)
		return err
	})
	if err == nil && len(created) > 0 {
		log.Printf("moved the model settings into API engine instances %s; PM picks its model on its bot card from now on", strings.Join(created, ", "))
	}
	return err
}

// instanceFor finds the OpenAI-compatible instance with cfg's address, key and model, or adds one.
func instanceFor(tx *sql.Tx, cfg ProviderConfig, suffix string, now int64) (key string, created bool, err error) {
	base := strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	var id int64
	err = tx.QueryRow(`SELECT id FROM api_engine_instances WHERE protocol='openai' AND base_url=? AND api_key=? AND model=? ORDER BY id LIMIT 1`,
		base, cfg.Key, cfg.Model).Scan(&id)
	if err == nil {
		// The instance had no image switch or price before; carry over what the old settings said.
		_, err = tx.Exec(`UPDATE api_engine_instances SET vision = MAX(vision, ?),
			price_in = CASE WHEN price_in=0 AND price_out=0 THEN ? ELSE price_in END,
			price_out = CASE WHEN price_in=0 AND price_out=0 THEN ? ELSE price_out END WHERE id=?`, cfg.Vision, cfg.PriceIn, cfg.PriceOut, id)
		return APIInstanceKey(id), false, err
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", false, err
	}
	r := apiInstanceRow{name: uniqueInstanceName(tx, instanceName(base, cfg.Model, suffix)), protocol: "openai", base: base, key: cfg.Key,
		m: cfg.Model, concurrency: 1, enabled: true, vision: cfg.Vision, priceIn: cfg.PriceIn, priceOut: cfg.PriceOut, updated: now}
	if err := insertAPIInstance(tx, &r); err != nil {
		return "", false, err
	}
	return APIInstanceKey(r.id), true, nil
}

// instanceName names a carried-over model after its service (api.deepseek.com → DeepSeek), else its model.
func instanceName(base, model, suffix string) string {
	known := map[string]string{"deepseek": "DeepSeek", "dashscope": "通义千问", "aliyuncs": "通义千问", "openrouter": "OpenRouter",
		"moonshot": "Kimi", "bigmodel": "智谱", "openai": "OpenAI", "anthropic": "Anthropic", "siliconflow": "硅基流动", "volces": "火山方舟"}
	name := model
	if u, err := url.Parse(base); err == nil && u.Hostname() != "" {
		for _, part := range strings.Split(u.Hostname(), ".") {
			if n, ok := known[part]; ok {
				name = n
				break
			}
		}
	}
	if suffix != "" {
		name += " " + suffix
	}
	if r := []rune(name); len(r) > apiInstanceNameMax {
		name = string(r[:apiInstanceNameMax])
	}
	return name
}

func uniqueInstanceName(tx *sql.Tx, name string) string {
	try := name
	for i := 2; apiInstanceNameTaken(tx, try, 0) != nil && i < 100; i++ {
		try = name + " " + strconv.Itoa(i)
	}
	return try
}
