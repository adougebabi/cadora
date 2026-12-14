package space

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// hangingDevEngine commits one file, leaves another file uncommitted, and then blocks until ctx ends.
type hangingDevEngine struct {
	key     string
	stopped chan struct{}
}

func (e hangingDevEngine) Info() engine.Info { return engine.Info{Key: e.key, Label: e.key} }
func (e hangingDevEngine) Available() bool   { return true }
func (e hangingDevEngine) Run(ctx context.Context, inv engine.Invocation, events chan<- engine.Event) (engine.Result, error) {
	if err := os.WriteFile(filepath.Join(inv.Dir, "part1.txt"), []byte("committed progress\n"), 0o644); err != nil {
		return engine.Result{}, err
	}
	if _, err := git(ctx, inv.Dir, "add", "part1.txt"); err != nil {
		return engine.Result{}, err
	}
	if _, err := git(ctx, inv.Dir, "commit", "-q", "-m", "T-241: part 1"); err != nil {
		return engine.Result{}, err
	}
	if err := os.WriteFile(filepath.Join(inv.Dir, "wip.txt"), []byte("uncommitted wip\n"), 0o644); err != nil {
		return engine.Result{}, err
	}
	events <- engine.Event{Kind: "log", Text: "working on part 2"}
	select {
	case <-ctx.Done():
		close(e.stopped)
		return engine.Result{}, ctx.Err()
	case <-time.After(60 * time.Second):
		return engine.Result{OK: true}, nil
	}
}

// resumingDevEngine checks that the earlier timed-out progress is present, adds a final file and finishes.
type resumingDevEngine struct {
	key      string
	sawPart1 *bool
	sawWIP   *bool
}

func (e resumingDevEngine) Info() engine.Info { return engine.Info{Key: e.key, Label: e.key} }
func (e resumingDevEngine) Available() bool   { return true }
func (e resumingDevEngine) Run(ctx context.Context, inv engine.Invocation, events chan<- engine.Event) (engine.Result, error) {
	if b, err := os.ReadFile(filepath.Join(inv.Dir, "part1.txt")); err == nil && strings.Contains(string(b), "committed progress") {
		*e.sawPart1 = true
	}
	if b, err := os.ReadFile(filepath.Join(inv.Dir, "wip.txt")); err == nil && strings.Contains(string(b), "uncommitted wip") {
		*e.sawWIP = true
	}
	if err := os.WriteFile(filepath.Join(inv.Dir, "done.txt"), []byte("finished\n"), 0o644); err != nil {
		return engine.Result{}, err
	}
	if _, err := git(ctx, inv.Dir, "add", "done.txt"); err != nil {
		return engine.Result{}, err
	}
	if _, err := git(ctx, inv.Dir, "commit", "-q", "-m", "T-241: finish"); err != nil {
		return engine.Result{}, err
	}
	return engine.Result{OK: true, Summary: "finished"}, nil
}

// initDevRepo creates a bare remote repository with an initial dev branch commit.
func initDevRepo(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	remote := filepath.Join(t.TempDir(), "remote.git")
	if _, err := gitIn(ctx, "", "init", "--bare", remote); err != nil {
		t.Fatal(err)
	}
	seed := t.TempDir()
	for _, args := range [][]string{
		{"init", "-b", "dev"},
		{"config", "user.name", "Test"},
		{"config", "user.email", "test@localhost"},
	} {
		if _, err := gitIn(ctx, seed, args...); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(seed, "README.md"), []byte("seed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"add", "README.md"},
		{"commit", "-q", "-m", "init"},
		{"remote", "add", "origin", remote},
		{"push", "-q", "origin", "dev"},
	} {
		if _, err := gitIn(ctx, seed, args...); err != nil {
			t.Fatal(err)
		}
	}
	return remote
}

// T-241 C1: when a single dev run hits its timeout, the space stops the engine, commits and pushes both
// committed and uncommitted progress to the task branch, reports TimedOut, and frees the slot; a follow-up
// run resumes from that exact branch progress.
func TestDevTimeoutStopsSavesProgressAndResumes(t *testing.T) {
	remote := initDevRepo(t)
	hangKey := "test-hang-timeout"
	resumeKey := "test-resume-timeout"
	stopped := make(chan struct{})
	var sawPart1, sawWIP bool
	engine.Register(hangingDevEngine{key: hangKey, stopped: stopped})
	engine.Register(resumingDevEngine{key: resumeKey, sawPart1: &sawPart1, sawWIP: &sawWIP})

	var mu sync.Mutex
	var reported []store.RunResult
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/events"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"cancel":false}`))
		case strings.HasSuffix(r.URL.Path, "/result"):
			var res store.RunResult
			if err := json.NewDecoder(r.Body).Decode(&res); err != nil {
				http.Error(w, err.Error(), 400)
				return
			}
			mu.Lock()
			reported = append(reported, res)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	node := &Node{
		Dir:     t.TempDir(),
		Cfg:     &Config{Server: srv.URL, SpaceID: "sp-1", Token: "tok"},
		HTTP:    srv.Client(),
		Log:     log.New(io.Discard, "", 0),
		running: map[string]context.CancelFunc{},
		runTimeout: func(spec store.RunSpec) time.Duration {
			if spec.Engine.Key == hangKey {
				// The deadline also covers worktree preparation and the engine's own commit; keep enough
				// headroom that a loaded test machine still reaches the hanging select before it expires.
				return 3 * time.Second
			}
			return 15 * time.Second
		},
	}
	// Warm the bare repo cache so git setup does not consume the short timeout under parallel test load.
	if _, err := node.cache(context.Background(), remote, nil); err != nil {
		t.Fatal(err)
	}

	spec1 := store.RunSpec{
		RunID:     "R-timeout-1",
		Kind:      "dev",
		TaskID:    "T-241",
		ProjectID: "demo",
		Repo:      store.RepoSpec{URL: remote, Target: "dev", Branch: "cadora/T-241"},
		Engine:    store.EngineSpec{Key: hangKey, MaxMinutes: 60},
		Brief:     "do work",
	}
	start := time.Now()
	node.execute(context.Background(), spec1)
	if time.Since(start) > 20*time.Second {
		t.Fatal("timed-out dev run did not stop promptly")
	}
	select {
	case <-stopped:
	default:
		t.Fatal("engine process was not canceled on timeout")
	}
	if len(node.runningIDs()) != 0 {
		t.Fatalf("slot not released after timeout: running=%v", node.runningIDs())
	}

	mu.Lock()
	if len(reported) != 1 {
		mu.Unlock()
		t.Fatalf("expected 1 reported result, got %d", len(reported))
	}
	res1 := reported[0]
	mu.Unlock()

	if !res1.TimedOut || res1.Outcome != "failed" || !res1.Pushed || res1.Commits < 2 || res1.HeadSHA == "" {
		t.Fatalf("unexpected timeout result: %+v", res1)
	}
	if !slices.Contains(res1.BranchFiles, "part1.txt") || !slices.Contains(res1.BranchFiles, "wip.txt") {
		t.Fatalf("saved branch files missing progress: %v", res1.BranchFiles)
	}

	// Verify the remote task branch has both committed and uncommitted progress.
	out, err := gitIn(context.Background(), remote, "ls-tree", "-r", "--name-only", "refs/heads/cadora/T-241")
	if err != nil {
		t.Fatalf("remote branch missing: %v", err)
	}
	if !strings.Contains(out, "part1.txt") || !strings.Contains(out, "wip.txt") {
		t.Fatalf("remote task branch missing saved files:\n%s", out)
	}

	// Requeued run resumes from the preserved branch and sees both files.
	spec2 := store.RunSpec{
		RunID:     "R-timeout-2",
		Kind:      "dev",
		TaskID:    "T-241",
		ProjectID: "demo",
		Repo:      store.RepoSpec{URL: remote, Target: "dev", Branch: "cadora/T-241"},
		Engine:    store.EngineSpec{Key: resumeKey, MaxMinutes: 60},
		Brief:     "continue work",
	}
	node.execute(context.Background(), spec2)
	if !sawPart1 || !sawWIP {
		t.Fatalf("resumed run lost prior progress: sawPart1=%v sawWIP=%v", sawPart1, sawWIP)
	}
	mu.Lock()
	res2 := reported[1]
	mu.Unlock()
	if res2.Outcome != "succeeded" || res2.TimedOut {
		t.Fatalf("resumed run should succeed: %+v", res2)
	}
}

func TestDevRunLimitDefaultsTo60Minutes(t *testing.T) {
	n := &Node{}
	if got := n.runLimit(store.RunSpec{Kind: "dev"}); got != 60*time.Minute {
		t.Fatalf("default dev runLimit = %v, want 60m", got)
	}
	if got := n.runLimit(store.RunSpec{Kind: "dev", Engine: store.EngineSpec{MaxMinutes: 45}}); got != 45*time.Minute {
		t.Fatalf("configured dev runLimit = %v, want 45m", got)
	}
}
