package api

import (
	"net/http"

	"cadora/internal/store"
)

// PM's model is the API engine instance on its bot card (chatmodel). What is left here is the helper model:
// an instance for summaries and failure explanations, or none (each project's PM model does that work).

type assistView struct {
	Engine string `json:"engine"` // "api:<id>", or "" for "the PM's model"
	Active string `json:"active"` // the instance's name ("" when none)
}

type providerView struct {
	Assist assistView `json:"assist"`
}

func (s *Server) providerView() providerView {
	var v providerView
	if s.Models != nil {
		v.Assist.Engine, v.Assist.Active = s.Models.AssistName()
	}
	return v
}

func (s *Server) providerRoutes(a func(string, handler)) {
	a("GET /api/v1/provider", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return s.providerView(), nil
	})
	a("PUT /api/v1/provider/assist", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Engine string `json:"engine"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		if _, err := s.Store.SaveAssistEngine(in.Engine); err != nil {
			return nil, err
		}
		return s.providerView(), nil
	})
}
