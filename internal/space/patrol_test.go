package space

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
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
	"cadora/internal/processes"
	"cadora/internal/store"
)

type patrolTransport struct{ http.Handler }

func (h patrolTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec.Result(), nil
}

func TestPatrol(t *testing.T) {
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	var audit bytes.Buffer
	n := &Node{Dir: t.TempDir(), Log: log.New(&audit, "", 0)}
	origin := filepath.Join(n.Dir, "origin")
	runGit := func(dir string, args ...string) { t.Helper(); _, err := git(ctx, dir, args...); must(err) }
	runGit(n.Dir, "init", "-q", "-b", "main", origin)
	runGit(origin, "-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "seed", "--allow-empty")
	cache, err := n.cache(ctx, origin, nil)
	must(err)
	s, err := store.Open(":memory:")
	must(err)
	defer s.Close()
	now := time.Now()
	s.Now = func() time.Time { return now }
	_, err = s.CreateProject("demo", "demo", origin, "main")
	must(err)
	code, err := s.CreateInvite()
	must(err)
	sp, token, err := s.JoinSpace(code, "test", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude", "script"}})
	must(err)
	must(s.AssignSpace("demo", sp))
	n.Cfg = &Config{Server: "http://localhost", SpaceID: sp, Token: token, PatrolIntervalSeconds: 1}
	n.HTTP = &http.Client{Transport: patrolTransport{(&api.Server{Store: s, Events: events.New()}).Handler(nil)}}
	messages := func() []model.Message { ms, err := s.Messages("group:demo"); must(err); return ms }
	next := func(kind string) string {
		t.Helper()
		spec, err := s.NextRun(sp)
		must(err)
		if spec == nil || spec.Kind != kind {
			t.Fatalf("expected %s, got %+v", kind, spec)
		}
		return spec.RunID
	}
	baseline := dirSize(filepath.Join(n.Dir, "space"))
	var branches []string
	var lastTask string
	for i, outcome := range []string{"done", "failed", "canceled", "done", "done"} {
		task, err := s.CreateTask("demo", store.NewTask{Title: fmt.Sprintf("task %d", i), Bot: "demo-dev-1"})
		must(err)
		id := next("dev")
		path := filepath.Join(n.workRoot(), id)
		lastTask = task.ID
		branches = append(branches, task.Branch)
		runGit(cache, "worktree", "add", "-qb", task.Branch, path, "main")
		cleanupFile(t, filepath.Join(path, "dist", "bundle"), 1<<20)
		size := dirSize(path)
		children := startPatrolProcesses(t, n.Dir, task.ID)
		keep := func() {
			t.Helper()
			before := len(messages())
			audit.Reset()
			must(n.patrol(ctx))
			checkCleanupPath(t, path, true)
			runGit(cache, "show-ref", "--verify", "--quiet", "refs/heads/"+task.Branch)
			if len(processes.Pending(n.Dir)[task.ID]) != 2 {
				t.Fatal("lost protected process")
			}
			if len(messages()) != before || !strings.Contains(audit.String(), "cleanup skip task="+task.ID+" path="+fmt.Sprintf("%q", id)) {
				t.Fatalf("missing skip or unexpected message: %s", audit.String())
			}
		}
		keep()
		if outcome == "canceled" {
			_, err = s.TaskAction(task.ID, "cancel")
			must(err)
		} else {
			must(s.FinishRun(sp, id, store.RunResult{Outcome: "succeeded", Commits: 1, HeadSHA: "abc"}))
			keep()
			verify := next("verify")
			if outcome == "failed" {
				must(s.FinishRun(sp, verify, store.RunResult{Outcome: "failed", Summary: "setup failed"}))
			} else {
				must(s.FinishRun(sp, verify, store.RunResult{Outcome: "succeeded", NoRecipe: true}))
				_, err = s.TaskAction(task.ID, "merge")
				must(err)
				must(s.FinishRun(sp, next("integrate"), store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc"}))
			}
		}
		before := len(messages())
		must(n.patrol(ctx))
		children()
		if outcome != "done" {
			checkCleanupPath(t, path, true)
			if ms := messages(); len(ms) != before+1 || !strings.Contains(fmt.Sprint(ms[before].Body["text"]), "未知") {
				t.Fatalf("process-only report: %v", ms[before:])
			}
			now = now.Add(72 * time.Hour)
			before = len(messages())
			must(n.patrol(ctx))
		}
		checkCleanupPath(t, path, false)
		if _, err := git(ctx, cache, "show-ref", "--verify", "--quiet", "refs/heads/"+task.Branch); err == nil {
			t.Fatal("branch survived")
		}
		ms := messages()
		if len(ms) != before+1 {
			t.Fatalf("expected one report: %s", audit.String())
		}
		m := ms[before]
		text := fmt.Sprint(m.Body["text"])
		if m.Author != "bot:demo-dev-1" || m.Kind != "text" || !strings.HasPrefix(text, "我清理了") || !strings.Contains(text, fmt.Sprintf("1 个工作目录、1 个临时分支，释放了 %d 字节", size)) {
			t.Fatalf("%+v", m)
		}
		must(n.patrol(ctx))
		if len(messages()) != len(ms) {
			t.Fatal("empty pass posted a message")
		}
	}
	if len(processes.Pending(n.Dir)) != 0 || len(n.workDirs()) != 0 || dirSize(filepath.Join(n.Dir, "space")) > baseline+256<<10 {
		t.Fatalf("residual resources: %s", audit.String())
	}
	// Restore just the refs after a simulated interruption; no worktree is left.
	for _, branch := range branches {
		runGit(cache, "branch", branch, "main")
	}
	before := len(messages())
	must(n.patrol(ctx))
	if ms := messages(); len(ms) != before+1 || ms[before].Body["text"] != "我清理了 5 个临时分支，释放的空间大小未知。" {
		t.Fatalf("branch report: %s", audit.String())
	}
	// A cache can be the only remaining artifact of a run.
	n.Cfg.DependencyCacheBytes = new(int64)
	entry := seedDependency(t, n, origin, lastTask, 512, time.Hour)
	before = len(messages())
	must(n.patrol(ctx))
	checkCleanupPath(t, entry, false)
	if ms := messages(); len(ms) != before+1 || ms[before].Body["text"] != "我清理了 1 个依赖缓存，释放了 512 字节空间。" {
		t.Fatalf("cache report: %s", audit.String())
	}

}

func startPatrolProcesses(t *testing.T, dir, task string) func() {
	t.Helper()
	ctx := processes.WithTask(t.Context(), dir, task)
	home, _ := os.UserHomeDir()
	browsers, _ := filepath.Glob(filepath.Join(home, ".cache/ms-playwright/chromium_headless_shell-*/chrome-*/headless_shell"))
	// Sandboxed builders may prohibit sockets, including Chromium's IPC.
	// Keep the PID and audit assertions in that case, using real child processes.
	probe, err := net.Listen("unix", filepath.Join(t.TempDir(), "probe"))
	if err == nil {
		probe.Close()
	}
	browser := exec.Command("sleep", "120")
	if err == nil && len(browsers) > 0 {
		browser = exec.Command(browsers[0], "--headless", "--no-sandbox", "--disable-gpu", "--user-data-dir="+t.TempDir(), "about:blank")
	} else {
		t.Logf("using a browser process double (socket probe: %v, Chromium: %v)", err, browsers)
	}
	server := exec.Command("sleep", "120")
	if node, lookup := exec.LookPath("node"); lookup == nil {
		script := `require('http').createServer().listen('server.sock',()=>require('fs').writeFileSync('ready',''))`
		if err != nil {
			t.Log("using a Node file watcher without a listening socket")
			script = `const fs=require('fs');fs.watch('.',()=>{});fs.writeFileSync('ready','')`
		}
		server = exec.Command(node, "-e", script)
		server.Dir = t.TempDir()
	} else {
		t.Log("using a dev server process double")
	}
	var waits []chan error
	var pids []int
	for _, cmd := range []*exec.Cmd{browser, server} {
		p, err := processes.Start(ctx, cmd)
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { done <- p.Wait(); close(done) }()
		t.Cleanup(func() {
			select {
			case <-done:
			default:
				p.Stop("test teardown")
				<-done
			}
		})
		waits = append(waits, done)
		pids = append(pids, cmd.Process.Pid)
	}
	if server.Dir != "" {
		deadline := time.Now().Add(5 * time.Second)
		for {
			if _, err := os.Stat(filepath.Join(server.Dir, "ready")); err == nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("dev server never started")
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	for i, done := range waits {
		select {
		case err := <-done:
			t.Fatalf("pid %d exited during startup: %v", pids[i], err)
		default:
		}
	}
	return func() {
		audit, err := os.ReadFile(filepath.Join(dir, "space", "runs", task, "cleanup.log"))
		if err != nil {
			t.Fatal(err)
		}
		for i, done := range waits {
			if !bytes.Contains(audit, []byte(fmt.Sprintf("pid=%d ", pids[i]))) {
				t.Fatalf("missing PID in cleanup log: %s", audit)
			}
			select {
			case <-done: // A graceful TERM handler may exit successfully.
			case <-time.After(5 * time.Second):
				t.Fatal("live process after cleanup")
			}
		}
	}
}

func TestPatrolInterval(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	calls := 0
	n := &Node{Dir: t.TempDir(), Cfg: &Config{Server: "http://localhost", PatrolIntervalSeconds: 1}, Log: log.Default()}
	n.HTTP = &http.Client{Transport: patrolTransport{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/space/v1/cleanup/plan" {
			t.Fatalf("unexpected request %s", r.URL)
		}
		calls++
		if calls == 2 {
			cancel()
		}
		fmt.Fprint(w, "{}")
	})}}
	start := time.Now()
	n.patrolLoop(ctx)
	if calls != 2 || time.Since(start) < 900*time.Millisecond {
		t.Fatalf("calls=%d elapsed=%v", calls, time.Since(start))
	}
}
