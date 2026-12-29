package space_test

import (
	"context"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/space"
	"cadora/internal/store"
)

// selfCheckFlow starts a control plane and a space on a repository whose recipe is given, creates a task
// for the script engine with the brief and checks, and returns the store, the task and the attempts file.
func selfCheckFlow(t *testing.T, recipe, brief string, checks []model.Check) (*store.Store, *model.Task, string) {
	t.Helper()
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "recipes"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "recipes", "verify.yaml"), []byte(recipe), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.DataDir = filepath.Join(tmp, "control")
	hub := events.New()
	st.OnChange = hub.Publish
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: hub, DataDir: st.DataDir}).Handler(nil))
	t.Cleanup(srv.Close)
	st.CreateProject("demo", "Demo", origin, "main")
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
	counter := filepath.Join(tmp, "attempts")
	brief = `n=$(cat ` + counter + ` 2>/dev/null || echo 0); n=$((n+1)); echo $n > ` + counter + "\n" + brief
	task, err := st.CreateTask("demo", store.NewTask{Title: "Greeting", Brief: brief, Bot: bot.ID,
		Criteria: []model.Criterion{{Text: "当打开 greeting.txt 时，应看到 hi"}}, Checks: checks})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
	return st, task, counter
}

func waitTask(t *testing.T, st *store.Store, id string, ok func(*model.Task) bool, what string) *model.Task {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for {
		got, _ := st.Task(id)
		if ok(got) {
			return got
		}
		if time.Now().After(deadline) {
			runs, _ := st.Runs(id)
			t.Fatalf("waiting for %s, task is %s (%s); runs: %+v", what, got.State, got.ParkedReason, runs)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// A project check the recipe lists under self_check (format, here) runs in the dev run's self-check even
// when the task has no checks of its own; its failure goes back to the engine before verification.
func TestSelfCheckRunsRecipeProjectChecks(t *testing.T) {
	st, task, counter := selfCheckFlow(t, `checks:
  - id: fmt
    run: grep -q tidy greeting.txt
  - id: slow
    run: "true"
self_check: [fmt]
`, `if [ $n -ge 2 ]; then echo "hi tidy" > greeting.txt; else echo "hi messy" > greeting.txt; fi; echo "attempt $n"`, nil)
	waitTask(t, st, task.ID, func(got *model.Task) bool { return got.State == "awaiting_merge" || got.State == "parked" }, "verification")
	got, _ := st.Task(task.ID)
	if got.ReworkCount != 0 {
		t.Fatalf("went round verification: %+v", got)
	}
	if n := run(t, filepath.Dir(counter), "cat", counter); n != "2" {
		t.Fatalf("the engine ran %s times, want 2 (once, then once for the self-check)", n)
	}
}

// The self-check keeps failing on a check the dev bot disputes: no second fix round and no verification,
// the task goes to PM's triage with the failure and the dispute.
func TestSelfCheckDisputeGoesToPM(t *testing.T) {
	st, task, counter := selfCheckFlow(t, "checks: []\n",
		`echo hi > greeting.txt; echo "做好了"; echo "标准异议 c1：检查找的是 hello，标准说的是 hi"`,
		[]model.Check{{ID: "c1", Run: "grep -q hello greeting.txt", Criteria: []string{"C1"}}})
	got := waitTask(t, st, task.ID, func(got *model.Task) bool { return got.State == "parked" }, "triage")
	if !st.InTriage(task.ID) || !strings.Contains(got.LastReport, "找的是 hello") || !strings.Contains(got.LastReport, "c1") {
		t.Fatalf("not triaged with the dispute: %q", got.LastReport)
	}
	runs, _ := st.Runs(task.ID)
	if len(runs) != 1 || runs[0].Kind != "dev" {
		t.Fatalf("runs = %+v", runs)
	}
	if n := run(t, filepath.Dir(counter), "cat", counter); n != "1" {
		t.Fatalf("the engine ran %s times, want 1 (a disputed check is not handed back)", n)
	}
}
