package api

import (
	"context"
	"net/http"
	"strings"
	"time"

	"cadora/internal/provider"
	"cadora/internal/store"
)

// providerView is the PM model settings as the app sees them: the key never leaves the server.
type providerView struct {
	URL      string  `json:"url"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
	Vision   bool    `json:"vision"`
	HasKey   bool    `json:"hasKey"`
	Active   string  `json:"active"` // the model PM is using now
}

// providerInput is a change from the app. An empty key keeps the saved one.
type providerInput struct {
	URL      string  `json:"url"`
	Key      string  `json:"key"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
	Vision   bool    `json:"vision"`
}

func (s *Server) providerName() string {
	if s.Provider == nil {
		return provider.Mock{}.Name()
	}
	return s.Provider.Name()
}

func (s *Server) providerView() (providerView, error) {
	cfg, _, err := s.Store.ProviderConfig()
	if err != nil {
		return providerView{}, err
	}
	return providerView{URL: cfg.URL, Model: cfg.Model, PriceIn: cfg.PriceIn, PriceOut: cfg.PriceOut, Vision: cfg.Vision, HasKey: cfg.Key != "", Active: s.providerName()}, nil
}

// merge applies the input over the saved settings. Clearing the address and model goes back to the mock and
// forgets the key.
func (s *Server) mergeProvider(in providerInput) (store.ProviderConfig, error) {
	old, _, err := s.Store.ProviderConfig()
	if err != nil {
		return old, err
	}
	cfg := store.ProviderConfig{URL: in.URL, Key: strings.TrimSpace(in.Key), Model: in.Model, PriceIn: in.PriceIn, PriceOut: in.PriceOut, Vision: in.Vision}
	if cfg.Key == "" {
		cfg.Key = old.Key
	}
	if strings.TrimSpace(cfg.URL) == "" && strings.TrimSpace(cfg.Model) == "" {
		cfg = store.ProviderConfig{}
	}
	return cfg, nil
}

func (s *Server) providerRoutes(a func(string, handler)) {
	a("GET /api/v1/provider", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return s.providerView()
	})
	a("PUT /api/v1/provider", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in providerInput
		if err := decode(r, &in, 16<<10); err != nil {
			return nil, err
		}
		cfg, err := s.mergeProvider(in)
		if err != nil {
			return nil, err
		}
		if cfg, err = s.Store.SaveProviderConfig(cfg); err != nil {
			return nil, err
		}
		if s.Provider != nil {
			s.Provider.Set(provider.WithVision(provider.New(cfg.URL, cfg.Key, cfg.Model, cfg.PriceIn, cfg.PriceOut), cfg.Vision))
		}
		return s.providerView()
	})
	// Test sends one short message with the given settings (not saved) and reports what came back.
	a("POST /api/v1/provider/test", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in providerInput
		if err := decode(r, &in, 16<<10); err != nil {
			return nil, err
		}
		cfg, err := s.mergeProvider(in)
		if err != nil {
			return nil, err
		}
		cfg.URL = strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
		cfg.Model = strings.TrimSpace(cfg.Model)
		if !cfg.Complete() {
			return nil, &store.Error{Status: 400, Code: "INCOMPLETE", Message: "fill in the API address, key and model first"}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		start := time.Now()
		res, err := provider.New(cfg.URL, cfg.Key, cfg.Model, 0, 0).Chat(ctx, provider.Request{Messages: []provider.Message{{Role: "user", Content: "Reply with the single word: ok"}}})
		if err != nil {
			return map[string]any{"ok": false, "error": err.Error()}, nil
		}
		reply := strings.TrimSpace(res.Message.Content)
		if len(reply) > 200 {
			reply = reply[:200] + "…"
		}
		return map[string]any{"ok": true, "reply": reply, "ms": time.Since(start).Milliseconds()}, nil
	})
}
