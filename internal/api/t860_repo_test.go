package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"cadora/internal/cadoraissue"
)

func TestCadoraIssueListUsesCadoraTargetRepo(t *testing.T) {
	s := t806APIStore(t)
	if _, err := s.CreateProject("p-ssh", "SSH", "git@github.com:acme/companion-chat.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProject("p-local", "Local", "/tmp/local-only", "main"); err != nil {
		t.Fatal(err)
	}
	h, ses := t840Handler(t, s, &cadoraissue.Auth{Store: s})

	for _, project := range []string{"p-ssh", "p-local"} {
		w := t840Request(h, http.MethodGet, "/api/v1/projects/"+project+"/cadora-issues", ses, false)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d: %s", project, w.Code, w.Body.String())
		}
		var out struct {
			Repo string `json:"repo"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out.Repo != cadoraissue.TargetRepo {
			t.Errorf("%s: repo = %q, want %q", project, out.Repo, cadoraissue.TargetRepo)
		}
	}
}
