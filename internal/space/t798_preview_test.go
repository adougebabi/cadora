package space

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// t798Design runs a code-mode design of task T-1 with a bot that runs script in the checkout.
func t798Design(t *testing.T, f *prepareFixture, runID, delivered, script string) (store.RunResult, bool) {
	t.Helper()
	spec := store.RunSpec{RunID: runID, TaskID: "T-1", Kind: "design", DesignMode: model.DesignModeCode,
		Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
	// Through JSON, so this file also builds, and fails on behaviour, against the code before T-798.
	if err := json.Unmarshal([]byte(`{"deliveredSha":"`+delivered+`"}`), &spec); err != nil {
		t.Fatal(err)
	}
	ran := false
	res := f.n.design(context.Background(), spec, newReporter(f.n, runID, nil), func(work, _ string, env map[string]string) (string, float64, bool, *store.RunResult) {
		ran = true
		f.sh(work, "PROTOTYPE_DIR='"+env["PROTOTYPE_DIR"]+"'\n"+script)
		return "做了页面", 0, true, nil
	})
	f.n.unclaim(runID)
	return res, ran
}

func t798Playwright(t *testing.T) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "playwright")
	if err := os.WriteFile(p, []byte("#!/bin/sh\nfor out; do :; done\nprintf png > \"$out\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv(envPlaywright(), p)
}

const t798Page = "mkdir -p web && echo page > web/page.html && echo /web/page.html > \"$PROTOTYPE_DIR/pages.txt\""

const t798Recipe = "services:\n  - name: preview\n    start: sh scripts/preview.sh {{port}}\n    timeout: 20\n"

// cadora: T-798 C1
// cadora: T-798 C2
func TestT798MissingPreviewScriptThenSynced(t *testing.T) {
	t798Playwright(t)
	f := newPrepareFixture(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte(`{"id":"A-1"}`)) }))
	defer srv.Close()
	f.n.HTTP, f.n.Cfg = srv.Client(), &Config{Server: srv.URL}
	// The old recipe's preview fails to start, so the design is committed but never delivered.
	f.commit(map[string]string{flow.RecipePath: "services:\n  - name: preview\n    start: exit 3\n    timeout: 5\n"})
	if res, ran := t798Design(t, f, "R-1", "", t798Page); !ran || res.Outcome != "failed" || res.Commits != 1 || !res.Pushed {
		t.Fatalf("first run should commit the design and fail at the preview: %+v", res)
	}
	design := gitT(t, f.origin, "rev-parse", "cadora/T-1")

	f.commit(map[string]string{flow.RecipePath: t798Recipe,
		"scripts/preview.sh": "exec python3 -m http.server \"$1\" --bind 127.0.0.1\n"})
	target := gitT(t, f.origin, "rev-parse", "main")
	res, ran := t798Design(t, f, "R-2", "", "true")
	if ran {
		t.Fatal("the design bot must not run while the task branch lacks the preview script")
	}
	if res.Outcome != "failed" || !res.NoRetry {
		t.Fatalf("want a failure that is not retried: %+v", res)
	}
	for _, want := range []string{"main 分支的验收配方", "scripts/preview.sh", "cadora/T-1", target[:8]} {
		if !strings.Contains(res.Summary, want) {
			t.Errorf("summary lacks %q: %s", want, res.Summary)
		}
	}
	if got := gitT(t, f.origin, "rev-parse", "cadora/T-1"); got != design {
		t.Fatalf("the design commit moved from %s to %s", design, got)
	}

	// Synced as told, the same commit is previewed though the bot has nothing left to change.
	f.sh(f.origin, "git checkout -q cadora/T-1 && git merge -q --no-edit "+target[:8]+" && git checkout -q main")
	synced := gitT(t, f.origin, "rev-parse", "cadora/T-1")
	res, ran = t798Design(t, f, "R-3", "", "echo /web/page.html > \"$PROTOTYPE_DIR/pages.txt\"")
	if !ran || res.Outcome != "succeeded" || res.HeadSHA != synced || len(res.Screenshots) != 2 {
		t.Fatalf("want the preview started from the existing commit %s: %+v", synced, res)
	}
	gitT(t, f.origin, "merge-base", "--is-ancestor", design, res.HeadSHA)

	// Once that version is delivered, a run that changes nothing is a failure as before.
	if res, _ := t798Design(t, f, "R-4", synced, "true"); res.Outcome != "failed" || !strings.Contains(res.Summary, "没有改动") {
		t.Fatalf("a revision without changes must fail: %+v", res)
	}
}

// cadora: T-798 C3
func TestT798PreviewFailureKeepsCommandAndFirstError(t *testing.T) {
	f := newPrepareFixture(t)
	f.commit(map[string]string{flow.RecipePath: t798Recipe,
		// The error is followed by more output than the tail keeps.
		"scripts/preview.sh": "echo building\necho 'Error: Cannot find module vite' >&2\ni=0; while [ $i -lt 60 ]; do echo \"  at frame $i\"; i=$((i+1)); done\nexit 1\n"})
	res, ran := t798Design(t, f, "R-1", "", t798Page)
	if !ran || res.Outcome != "failed" {
		t.Fatalf("want a preview failure: %+v", res)
	}
	raw, _ := json.Marshal(res)
	var got struct {
		PreviewFailure struct{ Command, Error string }
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if c := got.PreviewFailure.Command; !strings.HasPrefix(c, "sh scripts/preview.sh ") || strings.Contains(c, "{{port}}") {
		t.Errorf("command = %q, want it as it ran", c)
	}
	if e := got.PreviewFailure.Error; e != "Error: Cannot find module vite" {
		t.Errorf("error = %q", e)
	}
}
