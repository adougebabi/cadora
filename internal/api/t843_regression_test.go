package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/brand"
	"cadora/internal/cadoraissue"
)

func TestCadoraPATEndpointRemoved(t *testing.T) {
	s := t806APIStore(t)
	h, session := t840Handler(t, s, &cadoraissue.Auth{Store: s})
	r := httptest.NewRequest(http.MethodPut, t840Settings, strings.NewReader(`{"token":"legacy-personal-token"}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(csrfHeader, session.CSRF)
	r.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code < 400 || w.Code >= 500 {
		t.Errorf("legacy PUT returned %d, want 4xx", w.Code)
	}

	w = t840Request(h, http.MethodGet, t840Settings, session, false)
	if w.Code != http.StatusOK {
		t.Fatalf("settings returned %d", w.Code)
	}
	var settings map[string]json.RawMessage
	if err := json.Unmarshal(w.Body.Bytes(), &settings); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"hasToken", "tokenMasked", "updatedAt"} {
		if _, exists := settings[field]; exists {
			t.Errorf("settings contains legacy field %q", field)
		}
	}
}
