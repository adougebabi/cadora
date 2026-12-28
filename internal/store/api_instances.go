package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/engine"
	"cadora/internal/pricing"
)

// ---------- API engine instances (T-265) ----------
//
// Each row of api_engine_instances (T-264) is one model API the API engine can call: name, interface
// format, base URL, key, model, concurrency and an on/off switch. These are the management calls behind
// Settings → engines: add, edit, switch on/off, delete and test the connection.
//
// The key is written to the table and handed to the probe in memory only. Every view carries a masked form
// (maskKey: at most the last four characters), errors and logs never include it (T-167: keys stay out of
// the logs). Dispatch and limits per instance: see api_dispatch.go (T-266).

// APIInstanceKeyPrefix makes an instance's engine key ("api:3"): what a bot names as its engine, or fallback.
const APIInstanceKeyPrefix = engine.APIEngineKey + ":"

// APIInstanceKey is the engine key of instance id.
func APIInstanceKey(id int64) string { return APIInstanceKeyPrefix + strconv.FormatInt(id, 10) }

const (
	apiInstanceNameMax        = 40
	apiInstanceConcurrencyMax = 64
)

// APIInstanceView is one instance as the app shows it. The key itself never leaves the server.
type APIInstanceView struct {
	ID          int64  `json:"id"`
	Key         string `json:"key"` // engine key, "api:<id>"
	Name        string `json:"name"`
	Protocol    string `json:"protocol"`
	BaseURL     string `json:"baseUrl"`
	Model       string `json:"model"`
	HasKey      bool   `json:"hasKey"`
	KeyMasked   string `json:"keyMasked"`
	Concurrency int    `json:"concurrency"`
	Enabled     bool   `json:"enabled"`
	Ready       bool   `json:"ready"` // every setting filled in
	Updated     int64  `json:"updated"`
	// Vision: the model reads images (PM's chat refuses images otherwise). PriceIn/PriceOut are USD per million
	// tokens for PM's chat; 0 uses the built-in price table by model name.
	Vision bool `json:"vision"`
	// Effort is the thinking effort: "off", "auto" (the model's default) or one of the model's levels.
	Effort   string  `json:"effort"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
}

// APIInstanceInput adds or edits an instance. On edit, a nil field keeps the saved value; an empty Key keeps
// the saved key and ClearKey removes it.
type APIInstanceInput struct {
	Name        *string  `json:"name"`
	Protocol    *string  `json:"protocol"`
	BaseURL     *string  `json:"baseUrl"`
	Model       *string  `json:"model"`
	Key         string   `json:"key"`
	ClearKey    bool     `json:"clearKey"`
	Concurrency *int     `json:"concurrency"`
	Enabled     *bool    `json:"enabled"`
	Vision      *bool    `json:"vision"`
	Effort      *string  `json:"effort"`
	PriceIn     *float64 `json:"priceIn"`
	PriceOut    *float64 `json:"priceOut"`
}

// APIInstanceTest is the outcome of a connectivity test: OK, or the cause in one line (never the key).
type APIInstanceTest struct {
	OK        bool   `json:"ok"`
	Summary   string `json:"summary"`
	LatencyMs int64  `json:"latencyMs"`
}

type apiInstanceRow struct {
	id                           int64
	name, protocol, base, key, m string
	concurrency                  int
	enabled, vision              bool
	effort                       string
	priceIn, priceOut            float64
	updated                      int64
}

func (r apiInstanceRow) config() engine.APIConfig {
	return engine.APIConfig{Protocol: r.protocol, BaseURL: r.base, Key: r.key, Model: r.m, PriceIn: r.priceIn, PriceOut: r.priceOut}
}

func (r apiInstanceRow) view() APIInstanceView {
	return APIInstanceView{ID: r.id, Key: APIInstanceKey(r.id), Name: r.name, Protocol: r.protocol, BaseURL: r.base, Model: r.m,
		HasKey: strings.TrimSpace(r.key) != "", KeyMasked: maskKey(r.key), Concurrency: r.concurrency, Enabled: r.enabled,
		Ready: len(engine.APIEngineMissing(r.config())) == 0, Updated: r.updated, Vision: r.vision, Effort: r.effort, PriceIn: r.priceIn, PriceOut: r.priceOut}
}

const (
	apiInstanceConfigCols = `id, name, protocol, base_url, api_key, model, `
	apiInstanceStatusCols = `, enabled, updated, vision, effort, price_in, price_out`
	apiInstanceCols       = apiInstanceConfigCols + "max_concurrency" + apiInstanceStatusCols
	// Keep the scan layout for dispatch without loading the stored concurrency setting.
	apiDispatchInstanceCols = apiInstanceConfigCols + "0" + apiInstanceStatusCols
)

func scanAPIInstance(sc interface{ Scan(...any) error }) (apiInstanceRow, error) {
	var r apiInstanceRow
	err := sc.Scan(&r.id, &r.name, &r.protocol, &r.base, &r.key, &r.m, &r.concurrency, &r.enabled, &r.updated, &r.vision, &r.effort, &r.priceIn, &r.priceOut)
	if p := engine.NormalizeProtocol(r.protocol); p != "" {
		r.protocol = p
	}
	return r, err
}

func apiInstanceByID(q dbq, id int64) (apiInstanceRow, error) {
	return readAPIInstanceByID(q, id, apiInstanceCols)
}

func readAPIInstanceByID(q dbq, id int64, columns string) (apiInstanceRow, error) {
	r, err := scanAPIInstance(q.QueryRow(`SELECT `+columns+` FROM api_engine_instances WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, fail(404, "NOT_FOUND", "找不到这个 API 引擎实例（%d），可能已被删除", id)
	}
	return r, err
}

// APIInstances lists the instances by id. enabledOnly gives the selectable ones: a switched-off instance
// is left out of the engine choices at once.
func (s *Store) APIInstances(enabledOnly bool) ([]APIInstanceView, error) {
	query := `SELECT ` + apiInstanceCols + ` FROM api_engine_instances`
	if enabledOnly {
		query += ` WHERE enabled=1`
	}
	rows, err := s.db.Query(query + ` ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []APIInstanceView{}
	for rows.Next() {
		r, err := scanAPIInstance(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r.view())
	}
	return out, rows.Err()
}

// APIInstance is one instance.
func (s *Store) APIInstance(id int64) (*APIInstanceView, error) {
	r, err := apiInstanceByID(s.db, id)
	if err != nil {
		return nil, err
	}
	v := r.view()
	return &v, nil
}

// apply validates in and merges it into r (the saved row, or the defaults for a new instance).
func (in APIInstanceInput) apply(r *apiInstanceRow) error {
	if in.Name != nil {
		r.name = strings.TrimSpace(*in.Name)
	}
	if r.name == "" {
		return fail(400, "INVALID", "请填写实例名称")
	}
	if utf8.RuneCountInString(r.name) > apiInstanceNameMax {
		return fail(400, "INVALID", "实例名称最多 %d 个字", apiInstanceNameMax)
	}
	if in.Protocol != nil {
		if r.protocol = engine.NormalizeProtocol(*in.Protocol); r.protocol == "" {
			return fail(400, "INVALID", "接口格式只能是 anthropic 或 openai（OpenAI 兼容）")
		}
	}
	if in.BaseURL != nil {
		r.base = strings.TrimRight(strings.TrimSpace(*in.BaseURL), "/")
	}
	if r.base != "" && !strings.HasPrefix(r.base, "http://") && !strings.HasPrefix(r.base, "https://") {
		return fail(400, "BAD_URL", "Base URL 要以 http:// 或 https:// 开头")
	}
	if in.Model != nil {
		r.m = strings.TrimSpace(*in.Model)
	}
	if in.ClearKey {
		r.key = ""
	}
	if k := strings.TrimSpace(in.Key); k != "" {
		r.key = k
	}
	if len(r.key) > 500 || len(r.base) > 500 || len(r.m) > 200 {
		return fail(400, "INVALID", "API Key、Base URL 或模型名称过长")
	}
	if in.Concurrency != nil {
		r.concurrency = *in.Concurrency
	}
	if r.concurrency < 1 || r.concurrency > apiInstanceConcurrencyMax {
		return fail(400, "INVALID", "并发数要在 1 到 %d 之间", apiInstanceConcurrencyMax)
	}
	if in.Enabled != nil {
		r.enabled = *in.Enabled
	}
	if in.Vision != nil {
		r.vision = *in.Vision
	}
	if in.Effort != nil {
		r.effort = strings.TrimSpace(*in.Effort)
	}
	if r.effort == "" {
		r.effort = pricing.EffortOff
	}
	if c := pricing.ChoicesFor(r.m); r.effort != pricing.EffortOff && r.effort != pricing.EffortAuto && !slices.Contains(c.Efforts, r.effort) {
		switch {
		case in.Effort == nil: // the model changed under a saved level it does not take
			r.effort = pricing.EffortOff
		case len(c.Efforts) == 0:
			return fail(400, "INVALID", "模型 %s 没有思考强度档位，只能选关闭或模型默认", r.m)
		default:
			return fail(400, "INVALID", "模型 %s 的思考强度只能选 %s", r.m, strings.Join(c.Efforts, "/"))
		}
	}
	if in.PriceIn != nil {
		r.priceIn = *in.PriceIn
	}
	if in.PriceOut != nil {
		r.priceOut = *in.PriceOut
	}
	if r.priceIn < 0 || r.priceOut < 0 || r.priceIn > 10000 || r.priceOut > 10000 {
		return fail(400, "BAD_PRICE", "单价要在 0 到 10000 美元/百万 tokens 之间")
	}
	return nil
}

// apiInstanceNameTaken refuses a name another instance already has (ignoring case and spaces at the ends).
func apiInstanceNameTaken(tx *sql.Tx, name string, self int64) error {
	var other string
	err := tx.QueryRow(`SELECT name FROM api_engine_instances WHERE lower(trim(name))=lower(?) AND id!=? LIMIT 1`, name, self).Scan(&other)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return fail(409, "NAME_TAKEN", "已有名为「%s」的 API 引擎实例，请换一个名称", other)
}

// CreateAPIInstance adds an instance (enabled unless in says otherwise).
func (s *Store) CreateAPIInstance(in APIInstanceInput) (*APIInstanceView, error) {
	r := apiInstanceRow{protocol: "anthropic", concurrency: 1, enabled: true}
	if err := in.apply(&r); err != nil {
		return nil, err
	}
	err := s.write([]string{TopicSpaces, TopicBots}, func(tx *sql.Tx) error {
		if err := apiInstanceNameTaken(tx, r.name, 0); err != nil {
			return err
		}
		r.updated = s.now()
		if err := insertAPIInstance(tx, &r); err != nil {
			return err
		}
		// T-266: the new instance gets an engine account on every space, so it can be dispatched to.
		return refreshAPIEngineAccounts(tx, r.updated)
	})
	if err != nil {
		return nil, err
	}
	log.Printf("api engine instance %d added: %q %s %s key=%s", r.id, r.name, r.protocol, r.base, logKey(r.key))
	v := r.view()
	return &v, nil
}

// insertAPIInstance stores a new row and sets its id.
func insertAPIInstance(tx *sql.Tx, r *apiInstanceRow) error {
	res, err := tx.Exec(`INSERT INTO api_engine_instances(name,protocol,base_url,api_key,model,max_concurrency,enabled,updated,vision,effort,thinking,price_in,price_out)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, r.name, r.protocol, r.base, r.key, r.m, r.concurrency, r.enabled, r.updated, r.vision, r.effort, r.effort != pricing.EffortOff, r.priceIn, r.priceOut)
	if err != nil {
		return err
	}
	r.id, err = res.LastInsertId()
	return err
}

// UpdateAPIInstance edits an instance; fields left out keep their saved values.
func (s *Store) UpdateAPIInstance(id int64, in APIInstanceInput) (*APIInstanceView, error) {
	var v APIInstanceView
	var keyChanged bool
	err := s.write([]string{TopicSpaces, TopicBots, TopicTasks, TopicInbox, TopicMessages}, func(tx *sql.Tx) error {
		r, err := apiInstanceByID(tx, id)
		if err != nil {
			return err
		}
		old, oldBase := r.key, r.base
		if err := in.apply(&r); err != nil {
			return err
		}
		if err := apiInstanceNameTaken(tx, r.name, id); err != nil {
			return err
		}
		r.updated = s.now()
		if _, err := tx.Exec(`UPDATE api_engine_instances SET name=?,protocol=?,base_url=?,api_key=?,model=?,max_concurrency=?,enabled=?,updated=?,
			vision=?,effort=?,thinking=?,price_in=?,price_out=? WHERE id=?`, r.name, r.protocol, r.base, r.key, r.m, r.concurrency, r.enabled, r.updated,
			r.vision, r.effort, r.effort != pricing.EffortOff, r.priceIn, r.priceOut, id); err != nil {
			return err
		}
		keyChanged = old != r.key
		v = r.view()
		if id == 1 {
			// Instance 1 is the single API engine carried over (T-264): keep the old settings page in step.
			if _, err := tx.Exec(`UPDATE api_engine SET protocol=?,base_url=?,api_key=?,model=?,updated=? WHERE id=1`,
				r.protocol, r.base, r.key, r.m, r.updated); err != nil {
				return err
			}
		}
		return s.afterAPIInstanceChange(tx, r, (keyChanged && r.key != "") || oldBase != r.base)
	})
	if err != nil {
		return nil, err
	}
	if keyChanged {
		log.Printf("api engine instance %d edited: %q, key now %s", id, v.Name, logKey(v.KeyMasked))
	} else {
		log.Printf("api engine instance %d edited: %q", id, v.Name)
	}
	return &v, nil
}

// SetAPIInstanceEnabled switches an instance on or off. It takes effect at once: the selectable list
// (APIInstances(true)) is read from the table.
func (s *Store) SetAPIInstanceEnabled(id int64, enabled bool) (*APIInstanceView, error) {
	return s.UpdateAPIInstance(id, APIInstanceInput{Enabled: &enabled})
}

// apiInstanceRefs lists who still uses an instance: unfinished tasks that name it and bots (not deleted)
// that have it as their engine or fallback.
func apiInstanceRefs(q dbq, id int64) (tasks, bots []string, err error) {
	rows, err := q.Query(`SELECT id FROM tasks WHERE api_instance_id=? AND state NOT IN ('done','canceled') ORDER BY rowid`, id)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			rows.Close()
			return nil, nil, err
		}
		tasks = append(tasks, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	key := APIInstanceKey(id)
	rows, err = q.Query(`SELECT name, engine_key=? FROM bots WHERE deleted=0 AND (engine_key=? OR fallback_engine=?) ORDER BY name`, key, key, key)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var primary bool
		if err := rows.Scan(&name, &primary); err != nil {
			return nil, nil, err
		}
		if primary {
			bots = append(bots, name)
		} else {
			bots = append(bots, name+"（备用引擎）")
		}
	}
	return tasks, bots, rows.Err()
}

// listSome joins up to five names and says how many more there are.
func listSome(names []string) string {
	if len(names) <= 5 {
		return strings.Join(names, "、")
	}
	return fmt.Sprintf("%s 等 %d 个", strings.Join(names[:5], "、"), len(names))
}

// DeleteAPIInstance removes an instance from the table. An instance an unfinished task or a bot still uses
// is refused, naming who uses it.
func (s *Store) DeleteAPIInstance(id int64) error {
	var name string
	err := s.write([]string{TopicSpaces, TopicBots}, func(tx *sql.Tx) error {
		r, err := apiInstanceByID(tx, id)
		if err != nil {
			return err
		}
		name = r.name
		tasks, bots, err := apiInstanceRefs(tx, id)
		if err != nil {
			return err
		}
		if len(tasks) > 0 || len(bots) > 0 {
			var who, todo []string
			if len(tasks) > 0 {
				who = append(who, "任务 "+listSome(tasks))
				todo = append(todo, "等这些任务结束或取消")
			}
			if len(bots) > 0 {
				who = append(who, "bot "+listSome(bots))
				todo = append(todo, "给这些 bot 换一个引擎")
			}
			return fail(409, "IN_USE", "「%s」仍被引用，不能删除：%s。请先%s", r.name, strings.Join(who, "；"), strings.Join(todo, "，并"))
		}
		if _, err := tx.Exec(`DELETE FROM api_engine_instances WHERE id=?`, id); err != nil {
			return err
		}
		// T-266: its engine accounts go with it (nothing refers to it any more, see apiInstanceRefs).
		_, err = tx.Exec(`DELETE FROM engine_accounts WHERE engine=?`, apiInstanceLabel(id))
		return err
	})
	if err == nil {
		log.Printf("api engine instance %d deleted: %q", id, name)
	}
	return err
}

// TestAPIInstance sends one tiny request with the instance's saved settings. A failure is an answer, not an
// error: OK is false and Summary says why in one line. Neither the answer nor the log carries the key.
func (s *Store) TestAPIInstance(ctx context.Context, id int64) (*APIInstanceTest, error) {
	r, err := apiInstanceByID(s.db, id)
	if err != nil {
		return nil, err
	}
	start := time.Now()
	perr := engine.ProbeAPI(ctx, r.config())
	out := &APIInstanceTest{OK: perr == nil, Summary: "连通正常，接口接受了 API Key 和模型", LatencyMs: time.Since(start).Milliseconds()}
	if perr != nil {
		out.Summary = scrubKey(perr.Error(), r.key)
	}
	log.Printf("api engine instance %d test: ok=%t %dms key=%s %s", id, out.OK, out.LatencyMs, logKey(r.key), out.Summary)
	return out, nil
}

// logKey is how a key appears in a log line: masked, or "none".
func logKey(key string) string {
	if strings.HasPrefix(key, "••••") {
		return key
	}
	if m := maskKey(key); m != "" {
		return m
	}
	return "none"
}

// scrubKey removes key from text, as a last guard for anything that echoes the request.
func scrubKey(text, key string) string {
	if key = strings.TrimSpace(key); key != "" {
		text = strings.ReplaceAll(text, key, "***")
	}
	return text
}

// afterAPIInstanceChange brings the instance's engine accounts in step after an edit (T-266). Switched off
// or not set up, its accounts read missing at once: nothing more is dispatched to it, and the tasks queued
// on it wait without holding a slot (queued runs hold none; dispatch skips it, see engineUsable). A new key
// or base URL is the way out of "invalid key" and "no balance": those limits of this instance (only) are
// lifted and its waiting tasks continue.
func (s *Store) afterAPIInstanceChange(tx *sql.Tx, r apiInstanceRow, credentialsChanged bool) error {
	now := s.now()
	if credentialsChanged {
		if _, err := tx.Exec(`UPDATE engine_accounts SET `+clearLimit+`,fails=0
			WHERE engine=? AND state='limited' AND limit_source IN ('api_auth','api_balance')`, apiInstanceLabel(r.id)); err != nil {
			return err
		}
	}
	if err := refreshAPIEngineAccounts(tx, now); err != nil {
		return err
	}
	if credentialsChanged && r.runnable() {
		if _, err := resumeQuota(tx, now, "", "", ""); err != nil {
			return err
		}
	}
	return nil
}
