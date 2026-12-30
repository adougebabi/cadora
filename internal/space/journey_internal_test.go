package space

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// Walking a feature runs with the recipe's services up from the merged code, their addresses in the
// environment, and stops them afterwards; a service that does not start fails the run instead of the feature.
func TestJourneyRunsOnRealServices(t *testing.T) {
	f := newPrepareFixture(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte(`{"id":"A-1"}`)) }))
	defer srv.Close()
	f.n.HTTP, f.n.Cfg = srv.Client(), &Config{Server: srv.URL}
	recipe := "services:\n  - name: web\n    start: python3 -m http.server {{port}} --bind 127.0.0.1\n    health: /\n    timeout: 20\nchecks: []\n"
	f.commit(map[string]string{".cadora/recipes/verify.yaml": recipe, "merged.txt": "from-the-merged-code\n"})
	walk := func(id string) store.RunResult {
		cmd := `python3 -c "import os,json,urllib.request as u; b=os.environ['BASE_URL']; json.dump({'conclusion': b+' '+u.urlopen(b+'/merged.txt').read().decode().strip(), 'journey': {'status':'pass','steps':[{'step':'open','status':'pass'}]}}, open(os.environ['INVESTIGATION_DIR']+'/report.json','w'))"`
		return f.n.do(context.Background(), store.RunSpec{RunID: id, TaskID: "T-9", Kind: "investigate", Brief: "walk", Services: true,
			Repo:   store.RepoSpec{URL: f.origin, Target: "main"},
			Engine: store.EngineSpec{Key: "fake", ReadOnly: true, MaxMinutes: 5, Custom: &engine.CustomDef{Key: "fake", Binary: "sh", Command: cmd}}}, newReporter(f.n, id, nil))
	}
	res := walk("R-1")
	if res.Outcome != "succeeded" || res.Investigation == nil || res.Investigation.Journey == nil {
		t.Fatalf("walk: %+v", res)
	}
	base, body, _ := strings.Cut(res.Investigation.Conclusion, " ")
	if body != "from-the-merged-code" {
		t.Fatalf("the walk did not reach the merged code's service: %q", res.Investigation.Conclusion)
	}
	if r, err := http.Get(base); err == nil {
		r.Body.Close()
		t.Fatalf("the service is still up at %s", base)
	}

	f.commit(map[string]string{".cadora/recipes/verify.yaml": strings.Replace(recipe, "python3 -m http.server {{port}} --bind 127.0.0.1", "echo no-database; exit 1", 1)})
	if res := walk("R-2"); res.Outcome != "failed" || !strings.Contains(res.Summary, "服务没起来") {
		t.Fatalf("broken service: %+v", res)
	}
}
