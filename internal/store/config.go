package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// ProviderConfig is the PM model, set from the app's settings. An empty URL, key or model means the
// rule-based mock.
type ProviderConfig struct {
	URL      string  `json:"url"`
	Key      string  `json:"key"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`  // USD per million input tokens (0 when unknown)
	PriceOut float64 `json:"priceOut"` // USD per million output tokens
	Vision   bool    `json:"vision"`   // the model reads images (chat images are refused otherwise)
}

// Complete reports whether the config names a real model.
func (c ProviderConfig) Complete() bool { return c.URL != "" && c.Key != "" && c.Model != "" }

const providerKey = "provider"

// ProviderConfig returns the saved PM model settings; ok is false when nothing was ever saved.
func (s *Store) ProviderConfig() (cfg ProviderConfig, ok bool, err error) {
	var raw string
	err = s.db.QueryRow(`SELECT value FROM config WHERE key = ?`, providerKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return cfg, false, nil
	}
	if err != nil {
		return cfg, false, err
	}
	return cfg, true, json.Unmarshal([]byte(raw), &cfg)
}

// SaveProviderConfig checks, tidies and stores the PM model settings, and returns what it stored.
func (s *Store) SaveProviderConfig(cfg ProviderConfig) (ProviderConfig, error) {
	cfg.URL = strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	cfg.Key = strings.TrimSpace(cfg.Key)
	cfg.Model = strings.TrimSpace(cfg.Model)
	if cfg.URL != "" && !strings.HasPrefix(cfg.URL, "http://") && !strings.HasPrefix(cfg.URL, "https://") {
		return cfg, fail(400, "BAD_URL", "the API address must start with http:// or https://")
	}
	if cfg.PriceIn < 0 || cfg.PriceOut < 0 {
		return cfg, fail(400, "BAD_PRICE", "prices cannot be negative")
	}
	raw, _ := json.Marshal(cfg)
	return cfg, s.write([]string{"config"}, func(tx *sql.Tx) error {
		_, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, providerKey, string(raw))
		return err
	})
}
