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
	URL      string     `json:"url"`
	Model    string     `json:"model"`
	PriceIn  float64    `json:"priceIn"`
	PriceOut float64    `json:"priceOut"`
	Vision   bool       `json:"vision"`
	HasKey   bool       `json:"hasKey"`
	Active   string     `json:"active"` // the model PM is using now
	Assist   assistView `json:"assist"`
}

// assistView is the helper model (summaries, failure explanations). An empty URL borrows PM's address and key.
type assistView struct {
	URL      string  `json:"url"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
	HasKey   bool    `json:"hasKey"`
	Active   string  `json:"active"` // the helper model in use now; "" means PM's model does the work
}

// assistInput changes the helper model. An empty key keeps the saved one while the address stays the same;
// an empty model clears the helper (PM's model is used again).
type assistInput struct {
	URL      string  `json:"url"`
	Key      string  `json:"key"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
}

// providerInput is a change from the app. An empty key keeps the saved one.
type providerInput struct {
	URL      string  `json:"url"`
	Key      string  `json:"key"`
	Model    string  `json:"model"`
	PriceIn  float64 `json:"priceIn"`
	PriceOut float64 `json:"priceOut"`
	Vision   bool    `json:"vision"`
	// Assist, when present, changes the helper model too; absent leaves it as it is.
	Assist *assistInput `json:"assist,omitempty"`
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
	as, err := s.Store.AssistConfig()
	if err != nil {
		return providerView{}, err
	}
	av := assistView{URL: as.URL, Model: as.Model, PriceIn: as.PriceIn, PriceOut: as.PriceOut, HasKey: as.Key != ""}
	if s.Assist != nil {
		if p := s.Assist.Current(); p != nil {
			av.Active = p.Name()
		}
	} else if _, ok := as.Resolve(cfg); ok {
		av.Active = as.Model
	}
	return providerView{URL: cfg.URL, Model: cfg.Model, PriceIn: cfg.PriceIn, PriceOut: cfg.PriceOut, Vision: cfg.Vision, HasKey: cfg.Key != "", Active: s.providerName(), Assist: av}, nil
}

// mergeAssist applies the input over the saved helper settings.
func (s *Server) mergeAssist(in assistInput) (store.AssistConfig, error) {
	old, err := s.Store.AssistConfig()
	if err != nil {
		return old, err
	}
	cfg := store.AssistConfig{URL: strings.TrimRight(strings.TrimSpace(in.URL), "/"), Key: strings.TrimSpace(in.Key), Model: strings.TrimSpace(in.Model), PriceIn: in.PriceIn, PriceOut: in.PriceOut}
	if cfg.Key == "" && cfg.URL != "" && cfg.URL == old.URL {
		cfg.Key = old.Key
	}
	// Checked here, before PM's settings are saved, so a bad helper address does not leave a half-saved form.
	if cfg.URL != "" && !strings.HasPrefix(cfg.URL, "http://") && !strings.HasPrefix(cfg.URL, "https://") {
		return cfg, &store.Error{Status: 400, Code: "BAD_URL", Message: "the helper model's API address must start with http:// or https://"}
	}
	if cfg.PriceIn < 0 || cfg.PriceOut < 0 {
		return cfg, &store.Error{Status: 400, Code: "BAD_PRICE", Message: "prices cannot be negative"}
	}
	return cfg, nil
}

// buildAssist turns the saved settings into the helper model, or nil when PM's model should do the work.
func buildAssist(as store.AssistConfig, pm store.ProviderConfig) provider.Provider {
	cfg, ok := as.Resolve(pm)
	if !ok {
		return nil
	}
	return provider.New(cfg.URL, cfg.Key, cfg.Model, cfg.PriceIn, cfg.PriceOut)
}

// LoadAssist builds the helper model from the saved settings (the Switch holds nil when none is set).
func LoadAssist(st *store.Store) (*provider.Switch, error) {
	pm, _, err := st.ProviderConfig()
	if err != nil {
		return nil, err
	}
	as, err := st.AssistConfig()
	if err != nil {
		return nil, err
	}
	return provider.NewSwitch(buildAssist(as, pm)), nil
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
		var as store.AssistConfig
		if in.Assist != nil {
			if as, err = s.mergeAssist(*in.Assist); err != nil {
				return nil, err
			}
		} else if as, err = s.Store.AssistConfig(); err != nil {
			return nil, err
		}
		if cfg, err = s.Store.SaveProviderConfig(cfg); err != nil {
			return nil, err
		}
		if in.Assist != nil {
			if as, err = s.Store.SaveAssistConfig(as); err != nil {
				return nil, err
			}
		}
		if s.Provider != nil {
			s.Provider.Set(provider.WithVision(provider.New(cfg.URL, cfg.Key, cfg.Model, cfg.PriceIn, cfg.PriceOut), cfg.Vision))
		}
		if s.Assist != nil {
			// The helper may borrow PM's address and key, so it is rebuilt whenever either changes.
			s.Assist.Set(buildAssist(as, cfg))
		}
		return s.providerView()
	})
	// Test sends one short message with the given settings (not saved) and reports what came back.
	// ?target=assist tests the helper model instead (borrowing PM's address and key from the same form).
	a("POST /api/v1/provider/test", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in providerInput
		if err := decode(r, &in, 16<<10); err != nil {
			return nil, err
		}
		cfg, err := s.mergeProvider(in)
		if err != nil {
			return nil, err
		}
		if r.URL.Query().Get("target") == "assist" {
			if in.Assist == nil || strings.TrimSpace(in.Assist.Model) == "" {
				return nil, &store.Error{Status: 400, Code: "INCOMPLETE", Message: "fill in the helper model first"}
			}
			as, err := s.mergeAssist(*in.Assist)
			if err != nil {
				return nil, err
			}
			cfg.URL = strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
			cfg, _ = as.Resolve(cfg)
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
