package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"cadora/internal/cadoraissue"
)

func TestCadoraIssueListNormalizesProjectRepo(t *testing.T) {
	s := t806APIStore(t)
	if _, err := s.CreateProject("p-ssh", "SSH", "git@github.com:acme/app.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProject("p-local", "Local", "/tmp/local-only", "main"); err != nil {
		t.Fatal(err)
	}
	h, ses := t840Handler(t, s, &cadoraissue.Auth{Store: s})

	for _, tc := range []struct {
		project string
		want    string
	}{
		{"p-ssh", "acme/app"},
		{"p-local", cadoraissue.TargetRepo},
	} {
		w := t840Request(h, http.MethodGet, "/api/v1/projects/"+tc.project+"/cadora-issues", ses, false)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d: %s", tc.project, w.Code, w.Body.String())
		}
		var out struct {
			Repo string `json:"repo"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out.Repo != tc.want {
			t.Errorf("%s: repo = %q, want %q", tc.project, out.Repo, tc.want)
		}
	}
}
