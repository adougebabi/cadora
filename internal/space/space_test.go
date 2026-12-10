package space_test

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"os/exec"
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

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// TestFlowEndToEnd: a space joins with an invite and runs the whole flow on a real git repository:
// dev (wrong on the first try) → verify fails → automatic rework with the report → dev → verify passes →
// the person merges → integrate rebases, reruns the pre-merge check and pushes to main.
func TestFlowEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "recipes"), 0o755)
	// Project-wide checks: one that passes, one that is already broken on main (a baseline failure).
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "recipes", "verify.yaml"), []byte(`checks:
  - id: readme
    run: test -f README.md
  - id: lint
    run: test -f LINT_OK
pre_merge: [readme]
`), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main")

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
	if _, err := st.SaveSettings("demo", json.RawMessage(`{"mergeMode":"direct"}`)); err != nil {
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
	counter := filepath.Join(tmp, "attempts")
	brief := `n=$(cat ` + counter + ` 2>/dev/null || echo 0); n=$((n+1)); echo $n > ` + counter + `
if [ $n -ge 2 ]; then echo hi > greeting.txt; else echo bye > greeting.txt
  printf 'checks:\n  - id: lint\n    run: "true"\n' > .cadora/recipes/verify.yaml; fi; echo "attempt $n"`
	// On the first attempt the "agent" also rewrites the recipe to always pass: verification must ignore that,
	// because the recipe is read from the target branch.
	// The acceptance check belongs to the task (written by PM or the person), bound to criterion C1.
	task, err := st.CreateTask("demo", store.NewTask{Title: "Add a greeting", Brief: brief, Bot: bot.ID,
		Criteria: []model.Criterion{{Text: "当打开 greeting.txt 时，应看到 hi"}},
		Checks:   []model.Check{{ID: "greet", Run: "grep -q hi greeting.txt", Criteria: []string{"C1"}}}})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	go node.Run(ctx)

	waitFor := func(state string) *model.Task {
		deadline := time.Now().Add(30 * time.Second)
		for {
			got, _ := st.Task(task.ID)
			if got.State == state {
				return got
			}
			if time.Now().After(deadline) {
				runs, _ := st.Runs(task.ID)
				t.Fatalf("waiting for %s, task is %s (%s); runs: %+v", state, got.State, got.ParkedReason, runs)
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	got := waitFor("awaiting_merge")
	if got.ReworkCount != 1 || got.Criteria[0].Status != "pass" || got.Summary != "2 项检查通过，1 项基线失败（与这次改动无关）" {
		t.Fatalf("after verification: %+v", got)
	}
	// Someone else lands a commit on main meanwhile, so the merge has to rebase.
	run(t, seedRepo, "git", "pull", "-q", origin, "main")
	os.WriteFile(filepath.Join(seedRepo, "NOTES.md"), []byte("notes\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "notes")
	run(t, seedRepo, "git", "push", "-q", origin, "main")

	if _, err := st.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	waitFor("done")
	cancel()

	files := run(t, tmp, "git", "--git-dir", origin, "ls-tree", "--name-only", "main")
	if !strings.Contains(files, "greeting.txt") || !strings.Contains(files, "NOTES.md") {
		t.Fatalf("main files: %s", files)
	}
	if body := run(t, tmp, "git", "--git-dir", origin, "show", "main:greeting.txt"); body != "hi" {
		t.Fatalf("greeting = %q", body)
	}
	runs, _ := st.Runs(task.ID)
	kinds := []string{}
	for i := len(runs) - 1; i >= 0; i-- {
		kinds = append(kinds, runs[i].Kind+":"+runs[i].State)
	}
	if strings.Join(kinds, ",") != "dev:succeeded,verify:succeeded,dev:succeeded,verify:succeeded,integrate:succeeded" {
		t.Fatalf("runs = %v", kinds)
	}
}

// TestServicesHTTPAndScreenshots: the recipe starts a service on a free port, checks it over HTTP and takes
// a screenshot that is uploaded and attached to the verification card.
func TestServicesHTTPAndScreenshots(t *testing.T) {
	pw, _ := filepath.Abs("../../web/node_modules/.bin/playwright")
	if _, err := os.Stat(pw); err != nil {
		t.Skip("playwright is not installed in web/node_modules")
	}
	t.Setenv("CADORA_PLAYWRIGHT", pw)
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "index.html"), []byte("<h1>hello</h1>\n"), 0o644)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "recipes"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "recipes", "verify.yaml"), []byte(`services:
  - name: web
    start: python3 -m http.server {{port}} --bind 127.0.0.1
    health: /
    timeout: 20
checks:
  - id: page
    http: { url: /index.html, contains: [hello] }
screenshots:
  - { name: home, path: /index.html, viewports: [375] }
`), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main")

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	bot, _ := st.AddBot("demo", "dev", "脚本", "script")
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	task, _ := st.CreateTask("demo", store.NewTask{Title: "Say hi", Bot: bot.ID, Brief: `echo '<p>hi there</p>' >> index.html`,
		Criteria: []model.Criterion{{Text: "当打开首页时，应看到 hi there"}},
		Checks:   []model.Check{{ID: "hi", HTTP: &model.HTTPCheck{URL: "/index.html", Has: []string{"hi there"}}, Criteria: []string{"C1"}}}})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go (&space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}).Run(ctx)
	deadline := time.Now().Add(60 * time.Second)
	for {
		got, _ := st.Task(task.ID)
		if got.State == "awaiting_merge" {
			if got.Summary != "2 项检查全部通过" || got.Criteria[0].Status != "pass" {
				t.Fatalf("task = %+v", got)
			}
			break
		}
		if got.State == "parked" || time.Now().After(deadline) {
			runs, _ := st.Runs(task.ID)
			lines, _ := st.RunLog(runs[0].ID, 40)
			t.Fatalf("task is %s (%s); log:\n%s", got.State, got.ParkedReason, strings.Join(lines, "\n"))
		}
		time.Sleep(200 * time.Millisecond)
	}
	cancel()
	msgs, _ := st.Messages("group:demo")
	var shotID string
	for _, m := range msgs {
		if ev, ok := m.Body["evidence"].([]any); ok {
			for _, e := range ev {
				if mm := e.(map[string]any); mm["kind"] == "screenshot" {
					shotID, _ = mm["artifactId"].(string)
				}
			}
		}
	}
	if shotID == "" {
		t.Fatal("the verification card has no screenshot")
	}
	path, ctype, err := st.Artifact(shotID)
	data, _ := os.ReadFile(path)
	if err != nil || ctype != "image/png" || len(data) < 1000 || string(data[1:4]) != "PNG" {
		t.Fatalf("artifact %s: %v %s %d bytes", shotID, err, ctype, len(data))
	}
}
