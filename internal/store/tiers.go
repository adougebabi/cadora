package store

import (
	"database/sql"
	"slices"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/model"
)

// Model tiers: a bot runs cheap work on a cheap model and hard work on a strong one. Its ladder
// (model.Bot.Tiers) gives a model and a thinking effort for small, medium and large work; RunTier says
// which rung a run takes. Only the bot's primary engine uses the ladder: a fallback engine runs with its
// own defaults, since model names belong to one engine.

// RunTier is the rung of the ladder a run takes: checking work (the AI verify bot, conflict resolution) is
// small, writing a technical plan is large, and building (dev, design, investigate) follows the task's size.
// "" for runs that use no model (integrate, sync, knowledge).
func RunTier(kind, size string) string {
	switch kind {
	case "verify", "resolve":
		return "small"
	case "plan":
		return "large"
	case "dev", "design", "investigate":
		if size == "small" || size == "large" {
			return size
		}
		return "medium"
	}
	return ""
}

// applyTier sets a run's model and effort from its bot's ladder (or, for a 「默认」 rung, the global ladder), when the run is on the bot's own engine:
// a fallback engine, or the API engine (its model is in its own settings), keeps what it had.
func applyTier(tx *sql.Tx, sp *RunSpec, botID, size string) {
	tier := RunTier(sp.Kind, size)
	if tier == "" || botID == "" {
		return
	}
	var key, raw string
	if tx.QueryRow("SELECT engine_key, tiers FROM bots WHERE id=?", botID).Scan(&key, &raw) != nil {
		return
	}
	if sp.Engine.Key != key || isAPIKey(key) {
		return
	}
	var tiers map[string]model.ModelTier
	decodeJSON(raw, &tiers)
	t := tiers[tier]
	// 「默认」 (no model on the bot's rung) takes the global rung for its engine (设置 → 模型档位); a rung
	// overridden in the project (a model named) keeps its own model and effort. An effort set on a 「默认」
	// rung still wins over the global one.
	if t.Model == "" {
		if g, ok := globalTier(tx, key, tier); ok {
			t.Model = g.Model
			if t.Effort == "" {
				t.Effort = g.Effort
			}
		}
	}
	if t.Model != "" {
		sp.Engine.Model = t.Model
	}
	if t.Effort != "" && effortSupported(key, t.Effort) {
		sp.Engine.Effort = t.Effort
	}
}

// effortSupported: built-in engines take only their listed efforts; engines defined in the app or by
// plugins get whatever was set (they receive it as {effort} / $TASK_EFFORT).
func effortSupported(engineKey, effort string) bool {
	if info, ok := engine.EngineInfo(engineKey); ok {
		return slices.Contains(info.Efforts, effort)
	}
	return effort != "" && !strings.ContainsAny(effort, " \t\n\"'`$;|&")
}

// validateTierEfforts checks a bot's saved ladder against its engine: a built-in engine without an effort
// setting takes none, and one with takes only its own levels.
func validateTierEfforts(tx *sql.Tx, botID string) error {
	var key, raw string
	if err := tx.QueryRow("SELECT engine_key, tiers FROM bots WHERE id=?", botID).Scan(&key, &raw); err != nil {
		return err
	}
	var tiers map[string]model.ModelTier
	decodeJSON(raw, &tiers)
	for size, t := range tiers {
		if t.Effort == "" {
			continue
		}
		if isAPIKey(key) {
			return fail(400, "INVALID", "the API engine takes its model from its own settings; tiers do not apply")
		}
		if !effortSupported(key, t.Effort) {
			info, _ := engine.EngineInfo(key)
			if len(info.Efforts) == 0 {
				return fail(400, "INVALID", "%s has no thinking effort setting (%s tier)", engineLabel(key), size)
			}
			return fail(400, "INVALID", "%s takes effort %s, not %q (%s tier)", engineLabel(key), strings.Join(info.Efforts, "/"), t.Effort, size)
		}
	}
	return nil
}
