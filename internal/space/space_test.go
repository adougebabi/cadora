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
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/plugin"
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
	startNode(t, ctx, node)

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
	// The first attempt fails the task's own check: the dev run's self-check hands it back to the engine
	// and the second attempt passes, so verification passes the first time (no rework round).
	if got.ReworkCount != 0 || got.Criteria[0].Status != "pass" || got.Summary != "2 项检查通过，1 项基线失败（与这次改动无关）" {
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
	if strings.Join(kinds, ",") != "dev:succeeded,verify:succeeded,integrate:succeeded" {
		t.Fatalf("runs = %v", kinds)
	}
	if n := run(t, tmp, "cat", counter); n != "2" {
		t.Fatalf("the engine ran %s times, want 2 (once, then once for the self-check)", n)
	}
}

// A project-wide recipe page cannot prove a task-specific change.
func TestServicesHTTPAndScreenshots(t *testing.T) {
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
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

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
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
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
	if shotID != "" {
		t.Fatal("generic screenshot on verification card")
	}
	v, err := st.LatestVerification(task.ID)
	if err != nil || v == nil || v.ScreenshotIssue == "" || len(v.Screenshots) != 0 {
		t.Fatalf("missing screenshot notice: %+v %v", v, err)
	}
}

// TestDesignFlow: a design task produces a prototype (served locally, screenshotted, uploaded), the person
// asks for changes (version 2), approves it, and the dev task that waited starts with the prototype attached.
func TestDesignFlow(t *testing.T) {
	pw, _ := runnablePlaywright()
	if pw != "" {
		t.Setenv("CADORA_PLAYWRIGHT", pw)
	} else {
		// Avoid invoking npx -y playwright when no runnable browser is available on this host.
		t.Setenv("CADORA_PLAYWRIGHT", "false")
	}
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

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
	st.SaveSettings("demo", json.RawMessage(`{"mergeMode":"direct"}`))
	// Swap the default Claude bots for script bots so the test runs anywhere.
	st.UpdateBot("demo-design-1", store.BotPatch{Enabled: ptr(false)})
	st.UpdateBot("demo-dev-1", store.BotPatch{Enabled: ptr(false)})
	st.AddBot("demo", "design", "脚本设计", "script")
	devBot, _ := st.AddBot("demo", "dev", "脚本开发", "script")
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	// One brief serves both bots: as the design bot it writes a prototype; as the dev bot it copies the
	// approved prototype it was given into the repository.
	brief := `if [ -n "$PROTOTYPE_DIR" ]; then n=$(ls $PROTOTYPE_DIR/../previous.html 2>/dev/null | wc -l); printf '<!doctype html><meta charset=utf-8><h1>收藏夹 v%s</h1>' $((n+1)) > "$PROTOTYPE_DIR/index.html"; echo "design notes" > "$PROTOTYPE_DIR/notes.md"; echo "原型做好了";
else f=$(printf '%s' "$TASK_PROMPT" | grep -o '/[^（）]*/prototype/index.html' | head -1); cp "$f" page.html; echo "照原型实现了"; fi`
	task, err := st.CreateTask("demo", store.NewTask{Title: "收藏夹页面", Brief: brief, Bot: devBot.ID, Design: true,
		Criteria: []model.Criterion{{Text: "当打开收藏夹时，应看到标题"}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(task.Deps) != 1 {
		t.Fatalf("the dev task must wait for a design task: %+v", task)
	}
	designID := task.Deps[0]

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
	wait := func(id, state string) *model.Task {
		deadline := time.Now().Add(40 * time.Second)
		for {
			got, _ := st.Task(id)
			if got.State == state {
				return got
			}
			if got.State == "parked" || time.Now().After(deadline) {
				runs, _ := st.Runs(id)
				var log []string
				if len(runs) > 0 {
					log, _ = st.RunLog(runs[0].ID, 30)
				}
				t.Fatalf("%s: waiting for %s, is %s (%s)\n%s", id, state, got.State, got.ParkedReason, strings.Join(log, "\n"))
			}
			time.Sleep(150 * time.Millisecond)
		}
	}
	d := wait(designID, "awaiting_approval")
	p1, err := st.Prototype(d.PrototypeID)
	if err != nil || p1.Version != 1 || p1.Notes != "design notes\n" {
		t.Fatalf("prototype v1: %v %+v", err, p1)
	}
	if dev, _ := st.Task(task.ID); dev.State == "developing" || dev.State == "verifying" {
		t.Fatal("development must wait for the prototype to be approved")
	}
	if _, err := st.PrototypeFeedback(designID, "标题要大一点"); err != nil {
		t.Fatal(err)
	}
	d = wait(designID, "awaiting_approval")
	p2, _ := st.Prototype(d.PrototypeID)
	if p2.Version != 2 || p2.ID == p1.ID {
		t.Fatalf("prototype v2: %+v", p2)
	}
	path, _, _ := st.Artifact(p2.HTML)
	if html, _ := os.ReadFile(path); !strings.Contains(string(html), "v2") {
		t.Fatalf("v2 should build on v1: %s", html)
	}
	if _, err := st.TaskAction(designID, "approve"); err != nil {
		t.Fatal(err)
	}
	dev := wait(task.ID, "awaiting_merge")
	if dev.PrototypeID != p2.ID {
		t.Fatalf("dev task should carry the approved prototype: %+v", dev)
	}
	cancel()
	files := run(t, tmp, "git", "--git-dir", origin, "show", dev.Branch+":page.html")
	if !strings.Contains(files, "收藏夹 v2") {
		t.Fatalf("the dev bot should have the approved prototype: %s", files)
	}
	if pw != "" && len(p2.Screenshots) != 2 {
		t.Fatalf("prototype screenshots = %+v", p2.Screenshots)
	}
}

func ptr[T any](v T) *T { return &v }

func fileExists(p string) bool {
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

type pwProbeResult struct {
	cmd    string
	reason string
}

var (
	pwProbeMu    sync.Mutex
	pwProbeCache = map[string]pwProbeResult{}
)

// runnablePlaywright returns a Playwright CLI path that can actually launch a browser and capture
// a PNG on this host, or ("", reason) when Playwright or its browser runtime libraries are missing.
func runnablePlaywright() (string, string) {
	pw := strings.TrimSpace(os.Getenv("CADORA_PLAYWRIGHT"))
	if pw == "" {
		pw, _ = filepath.Abs("../../web/node_modules/.bin/playwright")
		if !fileExists(pw) {
			return "", "playwright is not installed in web/node_modules"
		}
	}
	pwProbeMu.Lock()
	if res, ok := pwProbeCache[pw]; ok {
		pwProbeMu.Unlock()
		return res.cmd, res.reason
	}
	pwProbeMu.Unlock()

	res := probePlaywright(pw)
	pwProbeMu.Lock()
	pwProbeCache[pw] = res
	pwProbeMu.Unlock()
	return res.cmd, res.reason
}

func probePlaywright(pw string) pwProbeResult {
	fields := strings.Fields(pw)
	if len(fields) == 0 {
		return pwProbeResult{reason: "playwright command is empty"}
	}
	dir, err := os.MkdirTemp("", "pw-probe-*")
	if err != nil {
		return pwProbeResult{reason: "playwright probe temp dir failed: " + err.Error()}
	}
	defer os.RemoveAll(dir)
	outFile := filepath.Join(dir, "probe.png")
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	args := append(fields[1:], "screenshot", "--viewport-size=100,100", "data:text/html,<h1>ok</h1>", outFile)
	out, err := exec.CommandContext(ctx, fields[0], args...).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		for _, line := range strings.Split(msg, "\n") {
			if s := strings.TrimSpace(line); s != "" && !strings.HasPrefix(s, "╔") && !strings.HasPrefix(s, "╚") {
				msg = s
				break
			}
		}
		return pwProbeResult{reason: "playwright browser cannot launch on this host: " + msg}
	}
	data, err := os.ReadFile(outFile)
	if err != nil || len(data) < 8 || string(data[1:4]) != "PNG" {
		return pwProbeResult{reason: "playwright probe did not produce a valid PNG"}
	}
	return pwProbeResult{cmd: pw}
}

// TestPluginEngineEndToEnd: an engine plugin installed on the space is reported to the control plane,
// a bot uses it, and a task runs through it to a pushed commit.
func TestPluginEngineEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	nodeDir := filepath.Join(tmp, "node")
	pluginTestBuild(t, filepath.Join(nodeDir, "plugins"))
	keys, errs := plugin.RegisterEngines(nodeDir)
	if len(errs) > 0 || len(keys) != 1 || keys[0] != "shout" {
		t.Fatalf("register: %v %v", keys, errs)
	}
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")
	st, _ := store.Open(":memory:")
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	if _, err := st.AddBot("demo", "dev", "插件", "shout"); err == nil {
		t.Fatal("no space reports shout yet: adding the bot must fail")
	}
	code, _ := st.CreateInvite()
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	bot, err := st.AddBot("demo", "dev", "插件", "shout")
	if err != nil {
		t.Fatal(err)
	}
	task, _ := st.CreateTask("demo", store.NewTask{Title: "make it loud", Bot: bot.ID})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
	deadline := time.Now().Add(30 * time.Second)
	for {
		got, _ := st.Task(task.ID)
		if got.State == "verifying" || got.State == "awaiting_merge" {
			break
		}
		if got.State == "parked" || time.Now().After(deadline) {
			t.Fatalf("task %s (%s)", got.State, got.ParkedReason)
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancel()
	if body := run(t, tmp, "git", "--git-dir", origin, "show", task.Branch+":SHOUT.md"); !strings.Contains(body, "MAKE IT LOUD") {
		t.Fatalf("SHOUT.md = %s", body)
	}
}

func pluginTestBuild(t *testing.T, dir string) {
	t.Helper()
	src, _ := filepath.Abs("../../examples/plugins/engine-shout")
	dst := filepath.Join(dir, "engine-shout")
	os.MkdirAll(dst, 0o755)
	raw, _ := os.ReadFile(filepath.Join(src, "plugin.json"))
	os.WriteFile(filepath.Join(dst, "plugin.json"), raw, 0o644)
	cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), "build", "-o", filepath.Join(dst, "engine-shout"), ".")
	cmd.Dir = src
	cmd.Env = append(os.Environ(), "GOTOOLCHAIN=local")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build plugin: %v %s", err, out)
	}
}

// TestKnowledgeFlow: the space sends the repository's knowledge to the control plane, dev briefs carry the
// rules that apply, and an approved proposal is committed and merged, after which the snapshot refreshes.
func TestKnowledgeFlow(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "rules"), 0o755)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "specs"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "direction.md"), []byte("# 方向\n\n做一个陪伴聊天应用。\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "rules", "no-alert.md"), []byte("# 不要用 alert 弹窗\n\n提示一律用页面内的提示条。\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "specs", "api.md"), []byte("---\npaths: [server/]\n---\n# 接口规范\n\n接口返回 JSON。\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	st, _ := store.Open(":memory:")
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", []byte(`{"mergeMode":"direct","autoMerge":true}`))
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})

	until := func(what string, ok func() bool) {
		t.Helper()
		deadline := time.Now().Add(40 * time.Second)
		for !ok() {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s", what)
			}
			time.Sleep(150 * time.Millisecond)
		}
	}
	until("the first snapshot", func() bool {
		v, _ := st.KnowledgeView("demo")
		return v != nil && len(v.Docs) == 3
	})

	// A dev run's brief carries the rule (always) but not the API spec (its paths do not match).
	bot, _ := st.AddBot("demo", "dev", "脚本", "script")
	task, _ := st.CreateTask("demo", store.NewTask{Title: "改首页", Brief: `printf '%s' "$TASK_PROMPT" > brief.txt; echo ok`, Bot: bot.ID, Areas: []string{"web/"}})
	until("the dev run", func() bool {
		got, _ := st.Task(task.ID)
		return got.State == "done" || got.State == "awaiting_merge" || got.State == "parked"
	})
	brief := run(t, tmp, "git", "--git-dir", origin, "show", task.Branch+":brief.txt")
	if !strings.Contains(brief, "不要用 alert 弹窗") || strings.Contains(brief, "接口返回 JSON") {
		t.Fatalf("brief knowledge section wrong:\n%s", brief)
	}

	// A proposal, approved, is committed and merged; the snapshot then includes it.
	p, err := st.ProposeKnowledge("demo", "rules/short-copy", "# 文案要短\n\n按钮文案不超过四个字。", "他说以后都这样", "pm")
	if err != nil {
		t.Fatal(err)
	}
	approved, err := st.ReviewProposal(p.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	until("the knowledge file on main", func() bool {
		out, err := exec.Command("git", "--git-dir", origin, "show", "main:.cadora/rules/short-copy.md").CombinedOutput()
		return err == nil && strings.Contains(string(out), "按钮文案不超过四个字")
	})
	until("the refreshed snapshot", func() bool {
		v, _ := st.KnowledgeView("demo")
		return v != nil && len(v.Docs) == 4
	})
	// The merged rule carries when it took effect and the task that wrote it; files seeded outside the
	// proposal flow carry neither.
	until("the rule's effective time", func() bool {
		v, _ := st.KnowledgeView("demo")
		for _, d := range v.Docs {
			if d.Path == ".cadora/rules/short-copy.md" {
				return d.Updated > 0 && d.TaskID == approved.TaskID
			}
		}
		return false
	})
	v, _ := st.KnowledgeView("demo")
	for _, d := range v.Docs {
		if d.Path != ".cadora/rules/short-copy.md" && (d.Updated != 0 || d.TaskID != "") {
			t.Fatalf("%s got an effective time it has no record of: %+v", d.Path, d)
		}
	}
	cancel()
}

// TestTwoSpacesSerialMerge (scope §14 #4): two tasks develop at the same time on two spaces; the merge queue
// lands them one after the other, the second rebased onto the first.
func TestTwoSpacesSerialMerge(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	st, _ := store.Open(":memory:")
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", []byte(`{"mergeMode":"direct","autoMerge":true,"designStage":false}`))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var spaceIDs [2]string
	var bots [2]*model.Bot
	for i, name := range []string{"vps", "mac"} {
		code, _ := st.CreateInvite()
		cfg, err := space.Join(filepath.Join(tmp, name), srv.URL, code, name, 1, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := st.AssignSpace("demo", cfg.SpaceID); err != nil {
			t.Fatal(err)
		}
		spaceIDs[i] = cfg.SpaceID
		bots[i], err = st.AddBoundBot("demo", "dev", name+" bot", cfg.SpaceID, "script")
		if err != nil {
			t.Fatal(err)
		}
		startNode(t, ctx, &space.Node{Dir: filepath.Join(tmp, name), Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
	}
	// Auto-merge needs every criterion proved by a check.
	proved := func(file string) ([]model.Criterion, []model.Check) {
		return []model.Criterion{{Text: "当打开 " + file + " 时，应能看到内容"}}, []model.Check{{ID: "c1", Run: "test -s " + file, Criteria: []string{"C1"}}}
	}
	c1, k1 := proved("a.txt")
	c2, k2 := proved("b.txt")
	t1, _ := st.CreateTask("demo", store.NewTask{Title: "加 a", Brief: "sleep 1; echo a > a.txt; echo 好了", Bot: bots[0].ID, Areas: []string{"a.txt"}, Criteria: c1, Checks: k1})
	t2, _ := st.CreateTask("demo", store.NewTask{Title: "加 b", Brief: "sleep 1; echo b > b.txt; echo 好了", Bot: bots[1].ID, Areas: []string{"b.txt"}, Criteria: c2, Checks: k2})

	deadline := time.Now().Add(60 * time.Second)
	for {
		x1, _ := st.Task(t1.ID)
		x2, _ := st.Task(t2.ID)
		if x1.State == "done" && x2.State == "done" {
			break
		}
		if x1.State == "parked" || x2.State == "parked" || time.Now().After(deadline) {
			t.Fatalf("tasks: %s %s (%s / %s)", x1.State, x2.State, x1.ParkedReason, x2.ParkedReason)
		}
		time.Sleep(150 * time.Millisecond)
	}
	cancel()
	var merges [][2]int64
	var devs [][2]int64
	for i, id := range []string{t1.ID, t2.ID} {
		runs, _ := st.Runs(id)
		for _, r := range runs {
			switch r.Kind {
			case "dev":
				if r.SpaceID != spaceIDs[i] {
					t.Errorf("%s developed on %s, want its bot's bound space %s", id, r.SpaceID, spaceIDs[i])
				}
				devs = append(devs, [2]int64{r.StartedAt, r.EndedAt})
			case "integrate":
				if r.State == "succeeded" {
					merges = append(merges, [2]int64{r.StartedAt, r.EndedAt})
				}
			}
		}
	}
	if len(devs) != 2 || !(devs[0][0] < devs[1][1] && devs[1][0] < devs[0][1]) {
		t.Errorf("development should overlap in time: %v", devs)
	}
	if len(merges) != 2 || (merges[0][0] < merges[1][1] && merges[1][0] < merges[0][1]) {
		t.Errorf("merges must not overlap: %v", merges)
	}
	files := run(t, tmp, "git", "--git-dir", origin, "ls-tree", "--name-only", "main")
	if !strings.Contains(files, "a.txt") || !strings.Contains(files, "b.txt") {
		t.Fatalf("main should have both changes: %s", files)
	}
}

// The merge-queue problem this guards against: several tasks developed side by side append to the same
// file. Each merge used to conflict with the one before it and send the task back to development, where
// the next merge made it conflict again. Now the merge queue settles it: every task lands with no rework.
func TestParallelTasksOnOneFileAllLand(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "list.txt"), []byte("start\n"), 0o644)
	os.MkdirAll(filepath.Join(seedRepo, ".cadora", "recipes"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, ".cadora", "recipes", "verify.yaml"), []byte("checks:\n  - id: list\n    run: grep -q start list.txt\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	st, _ := store.Open(":memory:")
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", []byte(`{"mergeMode":"direct","autoMerge":true,"designStage":false}`))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	code, _ := st.CreateInvite()
	cfg, err := space.Join(filepath.Join(tmp, "vps"), srv.URL, code, "vps", 3, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	startNode(t, ctx, &space.Node{Dir: filepath.Join(tmp, "vps"), Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})
	var ids []string
	for _, name := range []string{"a", "b", "c"} {
		b, _ := st.AddBot("demo", "dev", "bot-"+name, "script")
		// Auto-merge needs every criterion proved by a check.
		task, _ := st.CreateTask("demo", store.NewTask{Title: "加 " + name, Brief: "sleep 1; echo " + name + " >> list.txt; echo 好了", Bot: b.ID,
			Criteria: []model.Criterion{{Text: "当打开 list.txt 时，应能看到 " + name}}, Checks: []model.Check{{ID: "c1", Run: "grep -qx " + name + " list.txt", Criteria: []string{"C1"}}}})
		ids = append(ids, task.ID)
	}

	deadline := time.Now().Add(90 * time.Second)
	for {
		done := 0
		for _, id := range ids {
			x, _ := st.Task(id)
			if x.State == "done" {
				done++
			}
			if x.State == "parked" || time.Now().After(deadline) {
				t.Fatalf("%s: %s (%s)", id, x.State, x.ParkedReason)
			}
		}
		if done == len(ids) {
			break
		}
		time.Sleep(150 * time.Millisecond)
	}
	cancel()
	for _, id := range ids {
		x, _ := st.Task(id)
		runs, _ := st.Runs(id)
		devs := 0
		for _, r := range runs {
			if r.Kind == "dev" {
				devs++
			}
		}
		if x.ReworkCount != 0 || devs != 1 {
			t.Errorf("%s landed with %d reworks and %d dev runs", id, x.ReworkCount, devs)
		}
	}
	list := run(t, tmp, "git", "--git-dir", origin, "show", "main:list.txt")
	for _, name := range []string{"start", "a", "b", "c"} {
		if !strings.Contains(list, name+"\n") && !strings.HasSuffix(list, name) {
			t.Fatalf("main list.txt is missing %s: %q", name, list)
		}
	}
}
