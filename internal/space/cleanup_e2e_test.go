package space_test

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/space"
	"cadora/internal/store"
)

// TestWorktreesCleanedAfterReworks: a task is sent back twice by verification, then passes and is merged.
// The reworks resume the first Codex session in its directory, so dependencies are installed once. While the task is
// going the space keeps only that directory and its latest run's worktree; once it is done, none at all,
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
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", json.RawMessage(`{"mergeMode":"direct","reworkCap":5}`))
	bot, err := st.AddBot("demo", "dev", "Codex", "codex")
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
	installs := filepath.Join(tmp, "installs")
	bin := t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("CADORA_TEST_COUNTER", filepath.Join(tmp, "attempts"))
	t.Setenv("CADORA_TEST_INSTALLS", installs)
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
	defer cancel()
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	go node.Run(ctx)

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
		deadline := time.Now().Add(30 * time.Second)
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

	waitFor("awaiting_merge", state("awaiting_merge"))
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
	// Still going: the reused dev directory and the latest run (the passing verification) stay.
	waitFor("only the reused and the latest worktree", func() bool {
		d := taskDirs()
		return len(d) == 2 && d[0] == firstDev && d[1] == runs[0].ID
	})

	// The space reports what its worktrees and caches take: the reused directory with its one dependency
	// dir and the verification checkout, not one dependency dir per attempt.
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
