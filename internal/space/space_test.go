package space_test

import (
	"context"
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

// TestDevRunEndToEnd: a space joins with an invite, takes a task, runs the script engine in a worktree,
// commits, pushes the task branch to the origin repository, and the control plane records the result.
func TestDevRunEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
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
	if err := st.AssignSpace("demo", cfg.SpaceID); err != nil {
		t.Fatal(err)
	}
	task, err := st.CreateTask("demo", "Add a greeting", `echo "hi from $PWD" > greeting.txt && echo "wrote greeting.txt"`, bot.ID)
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	go node.Run(ctx)

	deadline := time.Now().Add(20 * time.Second)
	for {
		got, _ := st.Task(task.ID)
		if got.State == "verifying" {
			break
		}
		if time.Now().After(deadline) {
			runs, _ := st.Runs(task.ID)
			t.Fatalf("task stuck in %s (%s); runs: %+v", got.State, got.ParkedReason, runs)
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancel()

	// The origin repository has the task branch with the agent's file.
	files := run(t, tmp, "git", "--git-dir", origin, "ls-tree", "--name-only", task.Branch)
	if !strings.Contains(files, "greeting.txt") {
		t.Fatalf("branch %s files: %s", task.Branch, files)
	}
	runs, _ := st.Runs(task.ID)
	if len(runs) != 1 || runs[0].State != "succeeded" {
		t.Fatalf("runs = %+v", runs)
	}
	lines, _ := st.RunLog(runs[0].ID, 50)
	if !strings.Contains(strings.Join(lines, "\n"), "wrote greeting.txt") {
		t.Fatalf("log = %v", lines)
	}
	msgs, _ := st.Messages("group:demo")
	last := msgs[len(msgs)-1]
	if last.Kind != "result" || last.Body["headline"] != "已提交 1 个文件" {
		t.Fatalf("last group message = %+v", last)
	}
}
