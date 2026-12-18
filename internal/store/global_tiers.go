package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/model"
)

// Global model tiers (设置 → 模型档位, T-559): for each CLI engine, the model and thinking effort a bot takes
// on small, medium and large work when its own ladder says 「默认」 (no model). A bot whose rung names a
// model is overridden in its project and keeps its own rung. Stored as one JSON value in the config table:
// {"codex": {"small": {"model": "gpt-6-luna", "effort": "medium"}, ...}, ...}.

// GlobalTiers maps an engine key to its small/medium/large rungs.
type GlobalTiers map[string]map[string]model.ModelTier

const globalTiersKey = "model_tiers"

// GlobalTiers returns the saved global ladder (empty when never saved).
func (s *Store) GlobalTiers() (GlobalTiers, error) {
	var raw string
	err := s.db.QueryRow(`SELECT value FROM config WHERE key = ?`, globalTiersKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return GlobalTiers{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := GlobalTiers{}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return GlobalTiers{}, nil
	}
	return out, nil
}

// SaveGlobalTiers checks and stores the global ladder, replacing what was saved, and returns what it stored.
func (s *Store) SaveGlobalTiers(in GlobalTiers) (GlobalTiers, error) {
	clean := GlobalTiers{}
	for key, rungs := range in {
		key = strings.TrimSpace(key)
		if key == "" || isAPIKey(key) || key == "script" || !s.knownEngine(key) {
			return nil, fail(400, "INVALID", "engine %q takes no model tiers", key)
		}
		for size, t := range rungs {
			if size != "small" && size != "medium" && size != "large" {
				return nil, fail(400, "INVALID", "tiers are small, medium or large")
			}
			t.Model, t.Effort = strings.TrimSpace(t.Model), strings.TrimSpace(t.Effort)
			if len(t.Model) > 80 || strings.ContainsAny(t.Model, " \t\n\"'`$;|&") {
				return nil, fail(400, "INVALID", "model name %q is not valid", t.Model)
			}
			if t.Effort != "" && !effortSupported(key, t.Effort) {
				info, _ := engine.EngineInfo(key)
				if len(info.Efforts) == 0 {
					return nil, fail(400, "INVALID", "%s has no thinking effort setting (%s tier)", engineLabel(key), size)
				}
				return nil, fail(400, "INVALID", "%s takes effort %s, not %q (%s tier)", engineLabel(key), strings.Join(info.Efforts, "/"), t.Effort, size)
			}
			if t.Model == "" && t.Effort == "" {
				continue
			}
			if clean[key] == nil {
				clean[key] = map[string]model.ModelTier{}
			}
			clean[key][size] = t
		}
	}
	raw, _ := json.Marshal(clean)
	return clean, s.write([]string{"config"}, func(tx *sql.Tx) error {
		_, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, globalTiersKey, string(raw))
		return err
	})
}

// globalTier is the saved global rung for an engine and size, read inside a transaction.
func globalTier(tx *sql.Tx, engineKey, size string) (model.ModelTier, bool) {
	var raw string
	if tx.QueryRow(`SELECT value FROM config WHERE key = ?`, globalTiersKey).Scan(&raw) != nil {
		return model.ModelTier{}, false
	}
	var all GlobalTiers
	if json.Unmarshal([]byte(raw), &all) != nil {
		return model.ModelTier{}, false
	}
	t, ok := all[engineKey][size]
	return t, ok
}
