package space_test

import (
	"context"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/space"
	"cadora/internal/store"
)

// Kept criteria must leave tagged regression tests: a test that fails before the change and passes after
// proves its criterion; one that passes before the change too does not test it and fails the criterion;
// a guard criterion's test only has to pass; a kept criterion with no test fails.
func TestRegressionTestsBeforeAndAfter(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seed := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seed)
	os.WriteFile(filepath.Join(seed, "README.md"), []byte("hello\n"), 0o644)
	os.MkdirAll(filepath.Join(seed, ".cadora", "recipes"), 0o755)
	os.WriteFile(filepath.Join(seed, ".cadora", "recipes", "verify.yaml"), []byte(`checks:
  - id: readme
    run: test -f README.md
regression:
  - match: "tests/**/*.sh"
    run: "for f in {files}; do sh \"$f\" || exit 1; done"
`), 0o644)
	run(t, seed, "git", "add", ".")
	run(t, seed, "git", "commit", "-q", "-m", "init")
	run(t, seed, "git", "push", "-q", origin, "main", "main:dev")

	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	hub := events.New()
	st.OnChange = hub.Publish
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: hub, DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	if _, err := st.CreateProject("demo", "Demo", origin, "main"); err != nil {
		t.Fatal(err)
	}
	bot, err := st.AddBot("demo", "dev", "脚本", "script")
	if err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)

	// The "dev bot": makes the change and leaves three tests; C4 gets none.
	brief := `echo hi > greeting.txt; mkdir -p tests/ui
printf '# cadora: T-1 C1\ngrep -q hi greeting.txt\n' > tests/greeting.sh
printf '# cadora: T-1 C2\ntrue\n' > tests/ui/weak.sh
printf '# cadora: T-1 C3\ntest -f README.md\n' > tests/guard.sh
echo done`
	task, err := st.CreateTask("demo", store.NewTask{Title: "Add a greeting", Brief: brief, Bot: bot.ID, Criteria: []model.Criterion{
		{Text: "当打开 greeting.txt 时，应看到 hi", Keep: true},
		{Text: "当打开首页时，应显示问候", Keep: true},
		{Text: "当只改问候时，README 应不变", Keep: true, Guard: true},
		{Text: "当问候为空时，应显示占位", Keep: true},
	}})
	if err != nil || task.ID != "T-1" {
		t.Fatalf("task: %v %+v", err, task)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	startNode(t, ctx, node)

	deadline := time.Now().Add(60 * time.Second)
	var res *model.AcceptanceResult
	for {
		if a, err := st.AcceptanceResult(task.ID); err == nil && a != nil && a.State != "running" && len(a.Items) > 0 {
			res = a
			break
		}
		if time.Now().After(deadline) {
			got, _ := st.Task(task.ID)
			runs, _ := st.Runs(task.ID)
			a, aerr := st.AcceptanceResult(task.ID)
			t.Fatalf("no verification result; task %s %s / %q\nruns %+v\nacceptance %+v %v", got.State, got.ParkedReason, got.LastReport, runs, a, aerr)
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancel()
	status := map[string]string{}
	for _, it := range res.Items {
		status[it.ID] = it.Status
	}
	want := map[string]string{"regress-C1": "pass", "regress-C2": "fail", "regress-C3": "pass", "regress-C4": "fail", "readme": "pass"}
	for id, w := range want {
		if status[id] != w {
			t.Errorf("%s: %q, want %q (all: %v)", id, status[id], w, status)
		}
	}
}
