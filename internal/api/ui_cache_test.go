package api

import (
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestWebUICache(t *testing.T) {
	ui := fstest.MapFS{
		"index.html":                {Data: []byte("app")},
		"assets/index-Ab1_2-cD.js":  {},
		"assets/index-12345678.css": {},
		"assets/plain.js":           {},
		"sw.js":                     {},
	}
	handler := (&Server{}).Handler(ui)
	const year = "public, max-age=31536000, immutable"
	for _, tc := range []struct {
		path   string
		status int
		cache  string
	}{
		{"/", 200, "no-cache"},
		{"/index.html", 200, "no-cache"},
		{"/assets/index-Ab1_2-cD.js", 200, year},
		{"/assets/index-12345678.css", 200, year},
		{"/assets/plain.js", 200, ""},
		{"/sw.js", 200, ""},
		{"/assets/old-12345678.js", 404, ""},
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", tc.path, nil))
		if got := w.Header().Get("Cache-Control"); w.Code != tc.status || got != tc.cache {
			t.Errorf("%s: got %d %q, want %d %q", tc.path, w.Code, got, tc.status, tc.cache)
		}
	}
}
