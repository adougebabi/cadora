package space_test

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/processes"
	"cadora/internal/space"
	"cadora/internal/store"
)

type cleanupTransport struct{ http.Handler }

func (h cleanupTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Result(), nil
}

// TestWorktreesCleanedAfterReworks: a task is sent back twice by verification, then passes and is merged.
// The reworks resume the first Codex session in its directory, so dependencies are installed once. While the task is
// going the space keeps that directory and all verification worktrees; once it is done, none at all,
// and the repository cache no longer lists any of them. The space reports its disk use in hello.
func TestWorktreesCleanedAfterReworks(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	hub := events.New()
	st.OnChange = hub.Publish
	poll := api.NextPoll
	defer func() { api.NextPoll = poll }()
	api.NextPoll = 300 * time.Millisecond
	handler := (&api.Server{Store: st, Events: hub, DataDir: st.DataDir}).Handler(nil)
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", json.RawMessage(`{"mergeMode":"direct","reworkCap":5}`))
	bot, err := st.AddBot("demo", "dev", "Codex", "codex")
	if err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	id, token, err := st.JoinSpace(code, "laptop", 1, nil, space.Detect())
	cfg := &space.Config{Server: "http://localhost", SpaceID: id, Token: token, Slots: 1}
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	installs := filepath.Join(tmp, "installs")
	bin := t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("CADORA_TEST_COUNTER", filepath.Join(tmp, "attempts"))
	t.Setenv("CADORA_TEST_INSTALLS", installs)
	childFile := filepath.Join(tmp, "child")
	t.Setenv("CADORA_TEST_CHILD", childFile)
	// The fake CLI fails verification twice and accepts each follow-up only in the original session.
	codex := `#!/bin/sh
set -eu
prompt=$(cat)
n=$(cat "$CADORA_TEST_COUNTER" 2>/dev/null || echo 0)
n=$((n+1))
if [ "$n" -gt 1 ]; then
	case " $* " in
		*" resume original-dev-session - "*) ;;
		*) exit 2 ;;
	esac
	printf '%s\n' "$prompt" | grep -q '验收没有通过'
fi
if [ "$n" -eq 1 ]; then
 sleep 120 </dev/null >/dev/null 2>&1 &
 echo $! > "$CADORA_TEST_CHILD"
fi
echo "$n" > "$CADORA_TEST_COUNTER"
if [ ! -f node_modules/big.bin ]; then
	mkdir -p node_modules
	head -c 100000 /dev/zero > node_modules/big.bin
	echo "$n" >> "$CADORA_TEST_INSTALLS"
fi
echo node_modules > .gitignore
echo "$n" > attempt.txt
printf '%s\n' '{"type":"thread.started","thread_id":"original-dev-session"}' '{"type":"turn.completed","usage":{}}'
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(codex), 0o700); err != nil {
		t.Fatal(err)
	}
	task, err := st.CreateTask("demo", store.NewTask{Title: "Third time lucky", Bot: bot.ID,
		Criteria: []model.Criterion{{Text: "当打开 attempt.txt 时，应看到 3"}},
		Checks:   []model.Check{{ID: "third", Run: "grep -qx 3 attempt.txt", Criteria: []string{"C1"}}}})
	if err != nil {
		t.Fatal(err)
	}

	hello, disk := space.HelloEvery, space.DiskEvery
	space.HelloEvery, space.DiskEvery = 200*time.Millisecond, 0
	t.Cleanup(func() { space.HelloEvery, space.DiskEvery = hello, disk })
	ctx, cancel := context.WithCancel(context.Background())
	node := &space.Node{HTTP: &http.Client{Transport: cleanupTransport{handler}}, Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	stopped := make(chan struct{})
	go func() { defer close(stopped); node.Run(ctx) }()
	defer func() { cancel(); <-stopped }()

	work := filepath.Join(nodeDir, "space", "work")
	taskDirs := func() []string {
		runs, _ := st.Runs(task.ID)
		ids := map[string]bool{}
		for _, r := range runs {
			ids[r.ID] = true
		}
		var out []string
		entries, _ := os.ReadDir(work)
		for _, e := range entries {
			if ids[strings.TrimSuffix(e.Name(), "-base")] {
				out = append(out, e.Name())
			}
		}
		sort.Strings(out)
		return out
	}
	waitFor := func(what string, ok func() bool) {
		t.Helper()
		// Three real Git and verification cycles can take longer on a busy runner.
		deadline := time.Now().Add(time.Minute)
		for !ok() {
			if time.Now().After(deadline) {
				got, _ := st.Task(task.ID)
				runs, _ := st.Runs(task.ID)
				t.Fatalf("waiting for %s; task %s (%s), dirs %v, runs %+v", what, got.State, got.ParkedReason, taskDirs(), runs)
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	state := func(s string) func() bool {
		return func() bool { got, _ := st.Task(task.ID); return got.State == s }
	}

	registry := filepath.Join(nodeDir, "space", "runs", task.ID)
	defer func() {
		processes.Pending(nodeDir).Reap(map[string]string{task.ID: "canceled"})
	}()
	waitFor("awaiting_merge", func() bool {
		// C1 fails twice in a row, which hands the task to PM's triage (store/triage.go): stand in for PM
		// and send it back for the third attempt.
		if st.InTriage(task.ID) {
			st.TaskAction(task.ID, "retry")
			st.FinishTriage(task.ID)
		}
		return state("awaiting_merge")()
	})
	// The background process the first dev run left behind was stopped when that run ended (leftovers.go),
	// not kept until the task is done.
	pid := strings.TrimSpace(run(t, tmp, "cat", childFile))
	if _, err := os.Stat(filepath.Join(registry, "processes.json")); !os.IsNotExist(err) {
		data, _ := os.ReadFile(filepath.Join(registry, "processes.json"))
		t.Fatalf("processes still registered while awaiting merge: %s", data)
	}
	if log, _ := os.ReadFile(filepath.Join(registry, "cleanup.log")); !strings.Contains(string(log), "pid="+pid+" reason=run-ended") {
		t.Fatalf("dev child %s not stopped at the end of its run:\n%s", pid, log)
	}
	got, _ := st.Task(task.ID)
	if got.ReworkCount != 2 {
		t.Fatalf("rework count = %d", got.ReworkCount)
	}
	// Dependencies were installed by the first attempt only; the reworks said they reused its directory.
	if got := strings.TrimSpace(run(t, tmp, "cat", installs)); got != "1" {
		t.Fatalf("installs by attempt: %q", got)
	}
	runs, _ := st.Runs(task.ID) // newest first
	if len(runs) != 6 {
		t.Fatalf("runs = %+v", runs)
	}
	firstDev := runs[5].ID
	for _, r := range []int{3, 1} { // the two rework dev runs
		if r := runs[r]; r.Kind != "dev" || !strings.Contains(runLog(t, st, r.ID), "复用工作目录 "+firstDev) {
			t.Fatalf("run %s (%s) log does not show the reuse:\n%s", r.ID, r.Kind, runLog(t, st, r.ID))
		}
	}
	// Awaiting merge keeps all verification worktrees, even after rework.
	waitFor("all verification worktrees", func() bool {
		d := taskDirs()
		return len(d) == 4 && d[0] == firstDev && d[1] == runs[4].ID && d[2] == runs[2].ID && d[3] == runs[0].ID
	})

	// The space reports what its worktrees and caches take: the reused directory with its one dependency
	// dir and the verification checkouts, not one dependency dir per attempt.
	waitFor("disk use reported", func() bool {
		list, _ := st.Spaces()
		return len(list) == 1 && list[0].WorkBytes > 100000 && list[0].WorkBytes < 200000 && list[0].RepoBytes > 0
	})

	if _, err := st.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	waitFor("done", state("done"))
	waitFor("no worktrees left", func() bool { return len(taskDirs()) == 0 })
	caches, _ := filepath.Glob(filepath.Join(nodeDir, "space", "repos", "*.git"))
	if len(caches) != 1 {
		t.Fatalf("caches = %v", caches)
	}
	waitFor("worktree records pruned", func() bool {
		return !strings.Contains(run(t, caches[0], "git", "worktree", "list", "--porcelain"), work)
	})
	waitFor("local task branch removed", func() bool {
		return run(t, caches[0], "git", "branch", "--list", task.Branch) == ""
	})
	if body := run(t, tmp, "git", "--git-dir", origin, "show", "main:attempt.txt"); body != "3" {
		t.Fatalf("attempt.txt on main = %q", body)
	}
}

func runLog(t *testing.T, st *store.Store, runID string) string {
	t.Helper()
	lines, err := st.RunLog(runID, 1000)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Join(lines, "\n")
}

// Exercise both authenticated HTTP protocols without opening a listener.
func TestManualCleanupHeartbeat(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.SetPassword("me", "test-password"); err != nil {
		t.Fatal(err)
	}
	session, err := st.Login("me", "test-password")
	if err != nil {
		t.Fatal(err)
	}
	invite, _ := st.CreateInvite()
	id, token, err := st.JoinSpace(invite, "host", 1, nil, space.Detect())
	if err != nil {
		t.Fatal(err)
	}
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: t.TempDir()}).Handler(nil)
	node := &space.Node{HTTP: &http.Client{Transport: cleanupTransport{handler}}, Dir: t.TempDir(), Cfg: &space.Config{Server: "http://localhost", SpaceID: id, Token: token, Slots: 1}, Log: log.New(io.Discard, "", 0)}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	done := make(chan error, 1)
	go func() { done <- node.Run(ctx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	for {
		spaces, err := st.Spaces()
		if err != nil {
			t.Fatal(err)
		}
		if len(spaces) == 1 && spaces[0].Resources != nil && spaces[0].Resources.DiskBytes != nil {
			break
		}
		if ctx.Err() != nil {
			t.Fatal("no resource report")
		}
		time.Sleep(10 * time.Millisecond)
	}
	dir := filepath.Join(node.Dir, "space", "work", "unowned")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "data"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/api/v1/spaces/"+id+"/cleanup", nil).WithContext(ctx)
	req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	req.Header.Set("X-CSRF-Token", session.CSRF)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var result store.CleanupResult
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil || result.ID == "" || result.FreedBytes == nil || *result.FreedBytes != 0 {
		t.Fatalf("response %d %s", rec.Code, rec.Body)
	}
	usageReq := httptest.NewRequest(http.MethodGet, "/api/space/usage", nil)
	usageReq.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, usageReq)
	var usage map[string]*model.SpaceResources
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &usage) != nil {
		t.Fatalf("GET /api/space/usage: %d %s", rec.Code, rec.Body)
	}
	got := usage[id]
	if got == nil || got.DiskBytes == nil || *got.DiskBytes != 4 || len(got.Largest) != 1 || got.Largest[0].Path != "work/unowned" || got.Largest[0].Bytes != 4 {
		t.Fatalf("missing refreshed figures: %s", rec.Body)
	}
}
