package store

import (
	"database/sql"
	"fmt"
	"strconv"
	"strings"

	"cadora/internal/engine"
)

// ---------- dispatch and limits per API engine instance (T-266) ----------
//
// Each API engine instance is an engine of its own for dispatch and limits:
//
//   - engine key "api:<id>" (APIInstanceKey): what a bot names as its engine or fallback, and what a task
//     pinned to an instance (tasks.api_instance_id, set on dispatch or reassignment) runs on;
//   - engine account "API 引擎#<id>" (apiInstanceLabel): its limits, their evidence and their lifting are
//     kept there, per space, like any engine's. A limited instance stops only itself: the other instances
//     and the CLI engines (claude, codex, antigravity) have their own accounts and are not touched.
//
// The plain key "api" is "the API engine, whichever instance can run": with instances it is dispatched to
// the first one (by id) that is switched on, fully set up and not limited on that space; with a single
// healthy instance that is always the same one, so dispatch is what it was. Without any instance it falls
// back to the old single API engine (the api_engine table, account "API 引擎").
//
// The space always gets the adapter key "api" with the chosen instance's settings; the run keeps which
// instance it was (EngineSpec.APIInstance, and runs.engine is the instance's account).

// APIInstanceRef names the API engine instance a run used, for the run record.
type APIInstanceRef struct {
	ID   int64  `json:"id"`
	Key  string `json:"key"` // "api:<id>"
	Name string `json:"name"`
}

const apiInstanceLabelPrefix = engine.APIEngineLabel + "#"

// apiInstanceLabel is instance id's engine account (stable across renames).
func apiInstanceLabel(id int64) string { return apiInstanceLabelPrefix + strconv.FormatInt(id, 10) }

// apiInstanceIDOf parses an instance engine key ("api:3").
func apiInstanceIDOf(key string) (int64, bool) {
	rest, ok := strings.CutPrefix(key, APIInstanceKeyPrefix)
	if !ok {
		return 0, false
	}
	id, err := strconv.ParseInt(rest, 10, 64)
	return id, err == nil && id > 0
}

// apiInstanceIDOfLabel parses an instance engine account ("API 引擎#3").
func apiInstanceIDOfLabel(label string) (int64, bool) {
	rest, ok := strings.CutPrefix(label, apiInstanceLabelPrefix)
	if !ok {
		return 0, false
	}
	id, err := strconv.ParseInt(rest, 10, 64)
	return id, err == nil && id > 0
}

// isAPIKey: key is the API engine, plain or one instance.
func isAPIKey(key string) bool {
	_, inst := apiInstanceIDOf(key)
	return key == engine.APIEngineKey || inst
}

// isAPILabel: label is an API engine account, the old single one or an instance's.
func isAPILabel(label string) bool {
	_, inst := apiInstanceIDOfLabel(label)
	return label == engine.APIEngineLabel || inst
}

// apiInstanceRows lists every instance by id (nil on error).
func apiInstanceRows(q dbq) []apiInstanceRow {
	return readAPIInstanceRows(q, apiInstanceCols)
}

func dispatchAPIInstanceRows(q dbq) []apiInstanceRow {
	return readAPIInstanceRows(q, apiDispatchInstanceCols)
}

func readAPIInstanceRows(q dbq, columns string) []apiInstanceRow {
	rows, err := q.Query(`SELECT ` + columns + ` FROM api_engine_instances ORDER BY id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []apiInstanceRow
	for rows.Next() {
		r, err := scanAPIInstance(rows)
		if err != nil {
			return nil
		}
		out = append(out, r)
	}
	return out
}

// hasAPIInstances: dispatch goes by instance (otherwise the old single API engine is used).
func hasAPIInstances(q dbq) bool {
	var n int
	q.QueryRow("SELECT COUNT(*) FROM api_engine_instances").Scan(&n)
	return n > 0
}

// runnable: switched on and every setting filled in.
func (r apiInstanceRow) runnable() bool {
	return r.enabled && len(engine.APIEngineMissing(r.config())) == 0
}

// apiAccountKeys are the engine keys whose accounts stand behind key: the plain API engine key means every
// instance when there are instances; any other key is itself.
func apiAccountKeys(q dbq, key string) []string {
	if key != engine.APIEngineKey {
		return []string{key}
	}
	rows := dispatchAPIInstanceRows(q)
	if len(rows) == 0 {
		return []string{key}
	}
	keys := make([]string, 0, len(rows))
	for _, r := range rows {
		keys = append(keys, APIInstanceKey(r.id))
	}
	return keys
}

// pinAPIKey is the engine a task runs on when it is pinned to instance inst: an API engine key becomes
// that instance's; other engines (the CLI ones) are left alone.
func pinAPIKey(key string, inst int64) string {
	if inst > 0 && isAPIKey(key) {
		return APIInstanceKey(inst)
	}
	return key
}

// A task can narrow a generic API binding to an instance on the same space.
func dispatchAPIKey(key string, inst int64) string {
	if key == engine.APIEngineKey {
		return pinAPIKey(key, inst)
	}
	return key
}

// taskAPIInstance is the instance a task is pinned to (0: none).
func taskAPIInstance(q dbq, taskID string) int64 {
	return readTaskAPIInstance(sqlScan(q), taskID)
}

func readTaskAPIInstance(scan func(string, []any, ...any) error, taskID string) int64 {
	var id int64
	scan("SELECT api_instance_id FROM tasks WHERE id=?", []any{taskID}, &id)
	return id
}

// pickAPIInstance resolves an API engine key to the instance a run on spaceID uses now. An instance key is
// itself; the plain key picks the first usable instance by id, one below NearlyOutOfQuota first. ok=false:
// none can run here. Without instances the plain key stays the old single API engine.
func pickAPIInstance(tx *sql.Tx, spaceID, key, botID string) (string, bool) {
	if key != engine.APIEngineKey || !hasAPIInstances(tx) {
		return key, engineUsable(tx, spaceID, key, botID)
	}
	var reserve string
	for _, k := range apiAccountKeys(tx, key) {
		if !engineUsable(tx, spaceID, k, botID) {
			continue
		}
		if engineUtilization(tx, spaceID, k) < NearlyOutOfQuota {
			return k, true
		}
		if reserve == "" {
			reserve = k
		}
	}
	return reserve, reserve != ""
}

func dispatchAPIInstanceByID(q dbq, id int64) (apiInstanceRow, error) {
	return readAPIInstanceByID(q, id, apiDispatchInstanceCols)
}

// apiInstanceRunnable: instance id exists, is switched on and fully set up.
func apiInstanceRunnable(q dbq, id int64) bool {
	r, err := dispatchAPIInstanceByID(q, id)
	return err == nil && r.runnable()
}

// apiInstanceRef is what the run record keeps about the instance key names (nil for other keys).
func apiInstanceRef(q dbq, key string) *APIInstanceRef {
	id, ok := apiInstanceIDOf(key)
	if !ok {
		return nil
	}
	ref := &APIInstanceRef{ID: id, Key: key}
	if r, err := dispatchAPIInstanceByID(q, id); err == nil {
		ref.Name = r.name
	}
	return ref
}

// apiInstanceDisplay is how people read an engine key: an instance by its name, other keys by label.
func apiInstanceDisplay(q dbq, key string) string {
	if ref := apiInstanceRef(q, key); ref != nil {
		if ref.Name == "" {
			return engine.APIEngineLabel + "（实例 #" + strconv.FormatInt(ref.ID, 10) + "）"
		}
		return engine.APIEngineLabel + "「" + ref.Name + "」"
	}
	return engineLabel(key)
}

// apiInstanceBlocked says why instance key cannot take work at all (deleted, switched off, settings
// incomplete), "" when it can (a limit on an account is reported where the limits are).
func apiInstanceBlocked(q dbq, key string) string {
	id, ok := apiInstanceIDOf(key)
	if !ok {
		return ""
	}
	r, err := dispatchAPIInstanceByID(q, id)
	if err != nil {
		return fmt.Sprintf("API 引擎实例 #%d 已被删除：请改派到其他实例或引擎", id)
	}
	if !r.enabled {
		return "API 引擎实例「" + r.name + "」已停用：到「设置 → 引擎」重新启用，或改派到其他实例；在此之前不占槽位、不会发出请求"
	}
	if missing := engine.APIEngineMissing(r.config()); len(missing) > 0 {
		return "API 引擎实例「" + r.name + "」还没配置完整（缺 " + strings.Join(missing, "、") + "）：到「设置 → 引擎」补上后自动开工，在此之前不会发出请求"
	}
	return ""
}

// syncAPIInstanceAccounts brings a space's instance accounts in step with the instances: ok when the space
// declares the API engine and the instance is switched on and set up, missing otherwise. A limited account
// keeps its limit until it ends or is lifted (like every engine account).
func syncAPIInstanceAccounts(tx *sql.Tx, spaceID string, det Detected, now int64) error {
	declared := contains(det.Engines, engine.APIEngineKey)
	for _, r := range dispatchAPIInstanceRows(tx) {
		state := "missing"
		if declared && r.runnable() {
			state = "ok"
		}
		if _, err := tx.Exec(`INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,?,0)
			ON CONFLICT(space_id,engine) DO UPDATE SET state=excluded.state,limited_until=0,limit_reason='',limit_reset=0,limit_source='',limit_bot='',probe_at=0,probe_note='',probes=0
			WHERE engine_accounts.state!='limited' OR engine_accounts.limited_until<=?`,
			spaceID, apiInstanceLabel(r.id), state, now); err != nil {
			return err
		}
	}
	return nil
}

// validateAPIInstanceKey refuses an instance key that cannot be chosen: unknown, switched off or not set up.
func validateAPIInstanceKey(q dbq, key string) error {
	id, ok := apiInstanceIDOf(key)
	if !ok {
		if strings.HasPrefix(key, APIInstanceKeyPrefix) {
			return fail(400, "INVALID", "API 引擎实例 %s 写法不对，应为 api:<实例编号>", key)
		}
		return nil
	}
	r, err := apiInstanceByID(q, id)
	if err != nil {
		return err
	}
	if !r.enabled {
		return fail(400, "INVALID", "API 引擎实例「%s」已停用，请先在「设置 → 引擎」启用，或换一个实例", r.name)
	}
	if missing := engine.APIEngineMissing(r.config()); len(missing) > 0 {
		return fail(400, "INVALID", "API 引擎实例「%s」尚未配置完整（缺 %s），请前往「设置 → 引擎」补全", r.name, strings.Join(missing, "、"))
	}
	return nil
}

// botUsesAPI: botID's engine or fallback is the API engine (plain or an instance).
func botUsesAPI(q dbq, botID string) bool {
	var key, fallback string
	q.QueryRow("SELECT engine_key, fallback_engine FROM bots WHERE id=?", botID).Scan(&key, &fallback)
	return isAPIKey(key) || isAPIKey(fallback)
}

// setTaskAPIInstance pins a task to instance id (0 clears the pin). The task's bot must run on the API
// engine, and the instance must be choosable.
func setTaskAPIInstance(tx *sql.Tx, taskID, botID string, id int64) error {
	if id < 0 {
		return fail(400, "INVALID", "API 引擎实例编号不对")
	}
	if id > 0 {
		if err := validateAPIInstanceKey(tx, APIInstanceKey(id)); err != nil {
			return err
		}
		if !botUsesAPI(tx, botID) {
			return fail(400, "INVALID", "%s 用的不是 API 引擎，不能指定 API 引擎实例", firstNonEmpty(botName(tx, botID), botID))
		}
	}
	_, err := tx.Exec("UPDATE tasks SET api_instance_id=? WHERE id=?", id, taskID)
	return err
}
