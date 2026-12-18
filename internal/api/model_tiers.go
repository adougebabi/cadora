package api

import (
	"net/http"

	"cadora/internal/store"
)

// Global model tiers (设置 → 模型档位): the rungs a bot takes when its own ladder says 「默认」.
func (s *Server) modelTierRoutes(a func(string, handler)) {
	a("GET /api/v1/model-tiers", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return s.Store.GlobalTiers()
	})
	a("PUT /api/v1/model-tiers", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in store.GlobalTiers
		if err := decode(r, &in, 16<<10); err != nil {
			return nil, err
		}
		return s.Store.SaveGlobalTiers(in)
	})
}
