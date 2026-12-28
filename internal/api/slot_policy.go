package api

import (
	"cadora/internal/store"
	"encoding/json"
	"fmt"
	"net/http"
)

func (s *Server) slotPolicyRoutes(a func(string, handler)) {
	a("GET /api/v1/slot-policy", func(_ http.ResponseWriter, _ *http.Request, _ *store.Session) (any, error) {
		return s.Store.SlotPolicy()
	})
	a("PATCH /api/v1/slot-policy", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var raw map[string]json.RawMessage
		if err := decode(r, &raw, 4<<10); err != nil {
			return nil, err
		}
		v, ok := raw["projectFair"]
		if !ok || len(raw) != 1 {
			return nil, store.Fail(400, "INVALID", "projectFair is required")
		}
		var fair bool
		if json.Unmarshal(v, &fair) != nil {
			return nil, store.Fail(400, "INVALID", "projectFair must be a boolean")
		}
		return s.Store.SaveSlotPolicy(fair)
	})
	a("POST /api/v1/slot-overrides", func(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		var in struct {
			ProjectID string `json:"projectId"`
			Hours     *int   `json:"hours"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		if in.ProjectID == "" {
			return nil, store.Fail(400, "INVALID", "projectId is required")
		}
		hours := 4
		if in.Hours != nil {
			hours = *in.Hours
		}
		return s.Store.CreateSlotOverride(in.ProjectID, ses.User, hours)
	})
	a("DELETE /api/v1/slot-overrides/{id}", func(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		var id int64
		if _, err := fmt.Sscan(r.PathValue("id"), &id); err != nil || id <= 0 {
			return nil, store.Fail(400, "INVALID", "invalid override id")
		}
		if err := s.Store.RevokeSlotOverride(id, ses.User); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, nil
	})
}
