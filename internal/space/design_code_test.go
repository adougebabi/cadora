package space_test

import (
	"context"
	"encoding/json"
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

// fakePlaywright installs an executable script that pretends to be the Playwright CLI: it fetches
// the target URL (proving the preview service is actually serving it) and writes a valid PNG header
// plus metadata so tests can assert exact URLs, viewports, and uploads even without Chromium.
func fakePlaywright(t *testing.T) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "fake-playwright")
	script := `#!/bin/sh
set -e
# Expected args: screenshot --viewport-size=W,H --wait-for-timeout=500 --full-page <url> <out>
shift # screenshot
vp="$1"; shift
shift # wait-for-timeout
shift # full-page
url="$1"
out="$2"
python3 - "$url" "$vp" "$out" <<'PY'
import sys, urllib.request
url, vp, out = sys.argv[1], sys.argv[2], sys.argv[3]
# Strip hash fragment for HTTP fetch, just like a browser does.
fetch_url = url.split("#", 1)[0]
with urllib.request.urlopen(fetch_url, timeout=5) as r:
    body = r.read()
    assert r.status == 200, f"unexpected status {r.status}"
# Minimal valid PNG header + recorded URL/viewport so tests can verify what was captured.
png_sig = b"\x89PNG\r\n\x1a\n"
payload = f"{vp}|{url}|{len(body)}".encode("utf-8")
with open(out, "wb") as f:
    f.write(png_sig + payload)
PY
`
	if err := os.WriteFile(p, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func setupCodeDesignRepo(t *testing.T, verifyYAML string) (tmp, origin string) {
	t.Helper()
	tmp = t.TempDir()
	origin = filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.MkdirAll(filepath.Join(seedRepo, "web", "src", "mock"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, "web", "index.html"), []byte("<!doctype html><h1>home</h1>\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, "web", "inbox.html"), []byte("<!doctype html><h1>inbox</h1>\n"), 0o644)
	os.WriteFile(filepath.Join(seedRepo, "web", "src", "mock", "data.ts"), []byte("export const items = ['a']\n"), 0o644)
	if verifyYAML != "" {
		os.MkdirAll(filepath.Join(seedRepo, ".cadora", "recipes"), 0o755)
		os.WriteFile(filepath.Join(seedRepo, ".cadora", "recipes", "verify.yaml"), []byte(verifyYAML), 0o644)
	}
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")
	return tmp, origin
}

// TestCodeDesignFlowEndToEnd covers C1, C2, and C3:
//   - Code-mode design runs on its own branch (not detached), commits & pushes changes, never discards them.
//   - Brief tells the bot about real components, mock data, no backend edits, pages.txt, and summary.
//   - Recipe setup runs and the "preview" service (preferred over an earlier service) serves pages.txt for
//     375px and 1280px screenshots; RunResult includes branch, headSha, summary, and all screenshots.
//   - Version 2 after feedback continues from version 1's commit on the design branch, not from main.
func TestCodeDesignFlowEndToEnd(t *testing.T) {
	t.Setenv("CADORA_PLAYWRIGHT", fakePlaywright(t))
	verifyYAML := `setup:
  - echo setup-ran > .setup-marker
services:
  - name: api
    start: exit 1
    health: /
    timeout: 5
  - name: preview
    start: test -f .setup-marker && python3 -m http.server {{port}} --bind 127.0.0.1 --directory web
    health: /
    timeout: 20
`
	tmp, origin := setupCodeDesignRepo(t, verifyYAML)
	mainSHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", "main")

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 200 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()

	if _, err := st.CreateProject("demo", "Demo", origin, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveSettings("demo", json.RawMessage(`{"designMode":"code","mergeMode":"direct"}`)); err != nil {
		t.Fatal(err)
	}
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

	promptLog := filepath.Join(tmp, "prompt.txt")
	v2SawV1 := filepath.Join(tmp, "v2-saw-v1.txt")
	// Script design bot:
	// - v1: writes a frontend file + mock data update and lists two pages in $PROTOTYPE_DIR/pages.txt.
	// - v2: checks that v1's commit/file is already present on the branch, then appends a v2 change.
	brief := `printf '%s' "$TASK_PROMPT" > ` + promptLog + `
branch=$(git symbolic-ref --short HEAD)
test -n "$branch"
if [ ! -f web/design-v1.html ]; then
  echo '<!doctype html><h1>设计第一版</h1>' > web/design-v1.html
  echo "export const items = ['a', 'v1']" > web/src/mock/data.ts
  printf '/index.html\n/inbox.html\n' > "$PROTOTYPE_DIR/pages.txt"
  echo "设计了首页和收件箱第一版"
elif [ ! -f web/design-v2.html ]; then
  echo "yes" > ` + v2SawV1 + `
  echo '<!doctype html><h1>设计第二版</h1>' > web/design-v2.html
  printf '/design-v2.html\n/inbox.html\n' > "$PROTOTYPE_DIR/pages.txt"
  echo "按反馈优化了第二版界面"
else
  echo '<!doctype html><h1>设计第三版</h1>' > web/design-v3.html
  printf '/design-v3.html\n' > "$PROTOTYPE_DIR/pages.txt"
  echo "微调了第三版间距"
fi`

	devTask, err := st.CreateTask("demo", store.NewTask{
		Title:    "新版收藏夹",
		Brief:    brief,
		Bot:      devBot.ID,
		Design:   true,
		Criteria: []model.Criterion{{Text: "当打开收藏夹时，应看到新界面"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devTask.Deps) != 1 {
		t.Fatalf("expected 1 design dep, got %+v", devTask.Deps)
	}
	designID := devTask.Deps[0]
	designTask, err := st.Task(designID)
	if err != nil {
		t.Fatal(err)
	}
	if designTask.Branch == "" {
		t.Fatalf("code-mode design task must have its own branch, got %+v", designTask)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})

	waitState := func(id, want string) *model.Task {
		t.Helper()
		deadline := time.Now().Add(30 * time.Second)
		for {
			got, _ := st.Task(id)
			if got.State == want {
				return got
			}
			if got.State == "parked" || time.Now().After(deadline) {
				runs, _ := st.Runs(id)
				var lines []string
				if len(runs) > 0 {
					lines, _ = st.RunLog(runs[0].ID, 40)
				}
				t.Fatalf("%s: waiting for %s, got %s (%s)\n%s", id, want, got.State, got.ParkedReason, strings.Join(lines, "\n"))
			}
			time.Sleep(100 * time.Millisecond)
		}
	}

	// ---- Version 1 (C1 + C2) ----
	d1 := waitState(designID, "awaiting_approval")

	// Verify code-mode brief content.
	promptBytes, err := os.ReadFile(promptLog)
	if err != nil {
		t.Fatalf("read prompt log: %v", err)
	}
	prompt := string(promptBytes)
	for _, want := range []string{"web/src/mock/", "不接后端、不改服务端代码", "pages.txt", designTask.Branch} {
		if !strings.Contains(prompt, want) {
			t.Errorf("code-mode brief missing %q:\n%s", want, prompt)
		}
	}
	if strings.Contains(prompt, "不要改仓库里的任何文件") {
		t.Errorf("code-mode brief must not contain prototype-mode read-only instruction:\n%s", prompt)
	}

	// Verify commit & branch on origin (C1).
	v1SHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch)
	if v1SHA == mainSHA {
		t.Fatalf("expected new commit on %s, still at main %s", designTask.Branch, mainSHA)
	}
	if parent := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch+"^"); parent != mainSHA {
		t.Fatalf("v1 parent = %s, want main %s", parent, mainSHA)
	}
	changedFiles := strings.Fields(run(t, tmp, "git", "--git-dir", origin, "diff", "--name-only", mainSHA, v1SHA))
	for _, f := range changedFiles {
		if !strings.HasPrefix(f, "web/") {
			t.Fatalf("unexpected non-frontend file changed in code design commit: %v", changedFiles)
		}
	}
	if len(changedFiles) != 2 {
		t.Fatalf("changed files = %v, want web/design-v1.html and web/src/mock/data.ts", changedFiles)
	}

	// Verify RunResult carries screenshots (2 pages × 2 viewports = 4), branch, headSha, summary (C2).
	runs1, err := st.Runs(designID)
	if err != nil || len(runs1) != 1 {
		t.Fatalf("runs after v1 = %+v, err=%v", runs1, err)
	}
	res1, err := st.RunResultOf(runs1[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if res1.Outcome != "succeeded" || res1.Branch != designTask.Branch || res1.HeadSHA != v1SHA || !res1.Pushed || res1.Commits != 1 {
		t.Fatalf("v1 RunResult = %+v (want branch=%s head=%s)", res1, designTask.Branch, v1SHA)
	}
	if !strings.Contains(res1.Summary, "设计了首页和收件箱第一版") {
		t.Fatalf("v1 summary = %q", res1.Summary)
	}
	if len(res1.Screenshots) != 4 {
		t.Fatalf("v1 screenshots = %+v, want 4 (2 pages x 2 viewports)", res1.Screenshots)
	}
	gotShots := map[string]bool{}
	for _, sh := range res1.Screenshots {
		if sh.ArtifactID == "" {
			t.Fatalf("screenshot missing artifactId: %+v", sh)
		}
		path, ctype, err := st.Artifact(sh.ArtifactID)
		if err != nil || ctype != "image/png" {
			t.Fatalf("artifact %s: err=%v ctype=%s", sh.ArtifactID, err, ctype)
		}
		raw, _ := os.ReadFile(path)
		if !strings.HasPrefix(string(raw), "\x89PNG") {
			t.Fatalf("artifact %s is not PNG: %q", sh.ArtifactID, raw)
		}
		gotShots[sh.Name+":"+strings.TrimSpace(string(raw[8:]))] = true
	}
	// Check both viewports 375 and 1280 for both pages.
	wantPairs := []struct{ page, vp string }{
		{"/index.html", "--viewport-size=375,812"},
		{"/index.html", "--viewport-size=1280,900"},
		{"/inbox.html", "--viewport-size=375,812"},
		{"/inbox.html", "--viewport-size=1280,900"},
	}
	for _, wp := range wantPairs {
		found := false
		for k := range gotShots {
			if strings.Contains(k, wp.page) && strings.Contains(k, wp.vp) {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("missing screenshot for %s at %s; got %v", wp.page, wp.vp, gotShots)
		}
	}
	_ = d1

	// ---- Version 2 after feedback (C3, same-space worktree reuse) ----
	if _, err := st.PrototypeFeedback(designID, "按钮要再醒目一点"); err != nil {
		t.Fatal(err)
	}
	waitState(designID, "awaiting_approval")

	if _, err := os.Stat(v2SawV1); err != nil {
		t.Fatalf("v2 did not start from v1's branch contents: %v", err)
	}
	v2SHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch)
	if v2SHA == v1SHA {
		t.Fatalf("v2 did not push a new commit on %s", designTask.Branch)
	}
	if parent := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch+"^"); parent != v1SHA {
		t.Fatalf("v2 parent = %s, want v1 %s (must continue from v1, not main %s)", parent, v1SHA, mainSHA)
	}
	// Both v1 and v2 files must exist at v2 HEAD.
	if body := run(t, tmp, "git", "--git-dir", origin, "show", designTask.Branch+":web/design-v1.html"); !strings.Contains(body, "设计第一版") {
		t.Fatalf("v1 file lost on v2: %q", body)
	}
	if body := run(t, tmp, "git", "--git-dir", origin, "show", designTask.Branch+":web/design-v2.html"); !strings.Contains(body, "设计第二版") {
		t.Fatalf("v2 file missing: %q", body)
	}
	runs2, _ := st.Runs(designID)
	if len(runs2) != 2 {
		t.Fatalf("runs after v2 = %d, want 2", len(runs2))
	}
	res2, err := st.RunResultOf(runs2[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if res2.Outcome != "succeeded" || res2.Branch != designTask.Branch || res2.HeadSHA != v2SHA || res2.BaseSHA != v1SHA {
		t.Fatalf("v2 RunResult = %+v (want branch=%s base=%s head=%s)", res2, designTask.Branch, v1SHA, v2SHA)
	}
	if len(res2.Screenshots) != 4 {
		t.Fatalf("v2 screenshots = %+v, want 4", res2.Screenshots)
	}

	// ---- Version 3 without local reuse (fresh worktree, e.g. another space) ----
	os.Remove(filepath.Join(nodeDir, "space", "reuse.json"))
	if _, err := st.PrototypeFeedback(designID, "再微调一下间距"); err != nil {
		t.Fatal(err)
	}
	waitState(designID, "awaiting_approval")
	v3SHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch)
	if v3SHA == v2SHA {
		t.Fatalf("v3 did not push a new commit on %s", designTask.Branch)
	}
	if parent := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch+"^"); parent != v2SHA {
		t.Fatalf("v3 parent = %s, want v2 %s", parent, v2SHA)
	}
	cancel()
}

// TestCodeDesignFallbackFirstService verifies that when verify.yaml has no service named "preview",
// code-mode design starts the first service in services.
func TestCodeDesignFallbackFirstService(t *testing.T) {
	t.Setenv("CADORA_PLAYWRIGHT", fakePlaywright(t))
	verifyYAML := `services:
  - name: web
    start: python3 -m http.server {{port}} --bind 127.0.0.1 --directory web
    health: /
    timeout: 20
`
	tmp, origin := setupCodeDesignRepo(t, verifyYAML)
	st, _ := store.Open(":memory:")
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 200 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()

	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", json.RawMessage(`{"designMode":"code","mergeMode":"direct"}`))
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

	brief := `echo '<!doctype html><h1>ok</h1>' > web/page.html
printf '/page.html\n' > "$PROTOTYPE_DIR/pages.txt"
echo "做了页面"`
	devTask, err := st.CreateTask("demo", store.NewTask{Title: "测试回退服务", Brief: brief, Bot: devBot.ID, Design: true})
	if err != nil {
		t.Fatal(err)
	}
	designID := devTask.Deps[0]

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})

	deadline := time.Now().Add(30 * time.Second)
	for {
		got, _ := st.Task(designID)
		if got.State == "awaiting_approval" {
			break
		}
		if got.State == "parked" || time.Now().After(deadline) {
			t.Fatalf("unexpected state %s (%s)", got.State, got.ParkedReason)
		}
		time.Sleep(100 * time.Millisecond)
	}
	cancel()
	runs, _ := st.Runs(designID)
	res, _ := st.RunResultOf(runs[0].ID)
	if len(res.Screenshots) != 2 {
		t.Fatalf("screenshots = %+v, want 2 (375 + 1280)", res.Screenshots)
	}
}

// TestCodeDesignNoPreviewServiceFailsWithoutRetry covers C4:
// When verify.yaml is missing or defines no service, code-mode design fails with the exact fixed reason,
// does not invoke the bot, parks the task cleanly (not stuck), and does not retry.
func TestCodeDesignNoPreviewServiceFailsWithoutRetry(t *testing.T) {
	cases := []struct {
		name       string
		verifyYAML string
	}{
		{name: "no recipe", verifyYAML: ""},
		{name: "checks only without services", verifyYAML: "checks:\n  - id: unit\n    run: \"true\"\n"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tmp, origin := setupCodeDesignRepo(t, tc.verifyYAML)
			st, _ := store.Open(":memory:")
			defer st.Close()
			st.DataDir = filepath.Join(tmp, "control")
			api.NextPoll = 200 * time.Millisecond
			srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
			defer srv.Close()

			st.CreateProject("demo", "Demo", origin, "main")
			st.SaveSettings("demo", json.RawMessage(`{"designMode":"code","mergeMode":"direct"}`))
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

			botRan := filepath.Join(tmp, "bot-ran")
			devTask, err := st.CreateTask("demo", store.NewTask{
				Title:  "无预览服务测试",
				Brief:  "touch " + botRan,
				Bot:    devBot.ID,
				Design: true,
			})
			if err != nil {
				t.Fatal(err)
			}
			designID := devTask.Deps[0]

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})

			deadline := time.Now().Add(20 * time.Second)
			var got *model.Task
			for {
				got, _ = st.Task(designID)
				if got.State == "parked" {
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("timed out waiting for parked, state=%s (%s)", got.State, got.ParkedReason)
				}
				time.Sleep(100 * time.Millisecond)
			}
			// Wait briefly to be sure no retry is queued or picked up.
			time.Sleep(600 * time.Millisecond)
			cancel()

			if _, err := os.Stat(botRan); err == nil {
				t.Fatal("design bot must not be invoked when no preview service exists")
			}
			if got.ParkedReason != space.NoPreviewServiceMsg {
				t.Fatalf("parkedReason = %q, want %q", got.ParkedReason, space.NoPreviewServiceMsg)
			}
			if got.ReworkCount != 0 {
				t.Fatalf("reworkCount = %d, want 0 (no retry)", got.ReworkCount)
			}
			runs, err := st.Runs(designID)
			if err != nil || len(runs) != 1 {
				t.Fatalf("runs = %+v, want exactly 1 failed run (no retry)", runs)
			}
			if runs[0].State != "failed" || runs[0].Summary != space.NoPreviewServiceMsg {
				t.Fatalf("run = %+v, want failed with %q", runs[0], space.NoPreviewServiceMsg)
			}
			res, err := st.RunResultOf(runs[0].ID)
			if err != nil || !res.NoRetry || res.Summary != space.NoPreviewServiceMsg {
				t.Fatalf("run result = %+v, err=%v", res, err)
			}
			decisions, err := st.Decisions("open")
			if err != nil || len(decisions) != 1 || decisions[0].TaskID != designID {
				t.Fatalf("expected 1 open decision for %s so task is not stuck, got %+v, err=%v", designID, decisions, err)
			}
		})
	}
}

// TestCodeDesignApproveDevHandoffAndMergeEndToEnd covers T-30 C1, C2, C3, C4, and C5 end-to-end
// with a real git repository, control plane, and space node:
//   - Design v1 commits on cadora/<designID> with screenshots; Prototype record has branch + commitSha, no HTML.
//   - Feedback schedules v2 on the same branch; Prototype v2 is version 2 with new commitSha.
//   - Approving design finishes the design task without merging it; dev task's first run starts from
//     the design branch's latest commit (workspace has design files + git history has design commits)
//     and receives the "在已有界面上接真实数据" brief (not "按原型实现").
//   - Even after main advances, merging ONLY the dev branch lands both design and dev commits on main
//     with a single unified UI implementation.
func TestCodeDesignApproveDevHandoffAndMergeEndToEnd(t *testing.T) {
	t.Setenv("CADORA_PLAYWRIGHT", fakePlaywright(t))
	verifyYAML := `services:
  - name: preview
    start: python3 -m http.server {{port}} --bind 127.0.0.1 --directory web
    health: /
    timeout: 20
checks:
  - id: ui-wired
    run: grep -q 'REAL_API_DATA' web/favorites.html && test -f api/favorites.txt
`
	tmp, origin := setupCodeDesignRepo(t, verifyYAML)
	mainSHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", "main")

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 200 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()

	if _, err := st.CreateProject("demo", "Demo", origin, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveSettings("demo", json.RawMessage(`{"designMode":"code","mergeMode":"direct"}`)); err != nil {
		t.Fatal(err)
	}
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

	devPromptLog := filepath.Join(tmp, "dev-prompt.txt")
	devLogBefore := filepath.Join(tmp, "dev-git-log.txt")
	// One script handles both design bot ($PROTOTYPE_DIR is set) and dev bot ($PROTOTYPE_DIR is empty).
	brief := `if [ -n "$PROTOTYPE_DIR" ]; then
  if [ ! -f web/favorites.html ]; then
    echo '<!doctype html><h1>收藏夹 v1</h1><div id="data">MOCK_DATA</div>' > web/favorites.html
    printf '/favorites.html\n' > "$PROTOTYPE_DIR/pages.txt"
    echo "设计了收藏夹第一版界面"
  else
    echo '<!doctype html><h1>收藏夹 v2</h1><button>返回</button><div id="data">MOCK_DATA</div>' > web/favorites.html
    printf '/favorites.html\n' > "$PROTOTYPE_DIR/pages.txt"
    echo "按意见在空状态加了返回按钮"
  fi
else
  printf '%s' "$TASK_PROMPT" > ` + devPromptLog + `
  git rev-list HEAD > ` + devLogBefore + `
  # C3: the approved v2 design file must already be in the dev workspace before dev touches anything.
  grep -q '收藏夹 v2' web/favorites.html
  # Wire real data onto the existing UI file without duplicating it.
  sed 's/MOCK_DATA/REAL_API_DATA/' web/favorites.html > web/favorites.html.tmp && mv web/favorites.html.tmp web/favorites.html
  mkdir -p api
  echo "favorites endpoint" > api/favorites.txt
  echo "在已有界面上接入了真实收藏数据"
fi`

	devTask, err := st.CreateTask("demo", store.NewTask{
		Title:    "收藏夹页面",
		Brief:    brief,
		Bot:      devBot.ID,
		Design:   true,
		Criteria: []model.Criterion{{Text: "当打开收藏夹时，应展示真实数据"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	designID := devTask.Deps[0]
	designTask, _ := st.Task(designID)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)})

	waitState := func(id, want string) *model.Task {
		t.Helper()
		deadline := time.Now().Add(40 * time.Second)
		for {
			got, _ := st.Task(id)
			if got.State == want {
				return got
			}
			if got.State == "parked" || time.Now().After(deadline) {
				runs, _ := st.Runs(id)
				var lines []string
				if len(runs) > 0 {
					lines, _ = st.RunLog(runs[0].ID, 50)
				}
				t.Fatalf("%s: waiting for %s, got %s (%s)\n%s", id, want, got.State, got.ParkedReason, strings.Join(lines, "\n"))
			}
			time.Sleep(100 * time.Millisecond)
		}
	}

	// ---- Step 1: Design v1 (C1) ----
	d1 := waitState(designID, "awaiting_approval")
	v1SHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch)
	p1, err := st.Prototype(d1.PrototypeID)
	if err != nil || p1.Version != 1 || p1.HTML != "" || p1.Branch != designTask.Branch || p1.CommitSHA != v1SHA || len(p1.Screenshots) != 2 {
		t.Fatalf("p1 = %+v (want branch=%s sha=%s), err=%v", p1, designTask.Branch, v1SHA, err)
	}

	// ---- Step 2: Feedback -> Design v2 on same branch (C2) ----
	if _, err := st.PrototypeFeedback(designID, "空状态加一个返回按钮"); err != nil {
		t.Fatal(err)
	}
	d2 := waitState(designID, "awaiting_approval")
	v2SHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", designTask.Branch)
	if v2SHA == v1SHA {
		t.Fatalf("v2 did not advance design branch %s", designTask.Branch)
	}
	p2, err := st.Prototype(d2.PrototypeID)
	if err != nil || p2.Version != 2 || p2.HTML != "" || p2.Branch != designTask.Branch || p2.CommitSHA != v2SHA {
		t.Fatalf("p2 = %+v (want v2 branch=%s sha=%s), err=%v", p2, designTask.Branch, v2SHA, err)
	}

	// Advance origin/main with an unrelated commit before dev merges to verify rebase keeps design + dev commits.
	other := filepath.Join(tmp, "other")
	run(t, tmp, "git", "clone", "-q", origin, other)
	os.WriteFile(filepath.Join(other, "OTHER.md"), []byte("main moved\n"), 0o644)
	run(t, other, "git", "add", ".")
	run(t, other, "git", "commit", "-q", "-m", "unrelated main commit")
	run(t, other, "git", "push", "-q", "origin", "main")
	movedMainSHA := run(t, tmp, "git", "--git-dir", origin, "rev-parse", "main")
	if movedMainSHA == mainSHA {
		t.Fatal("main did not advance")
	}

	// ---- Step 3: Approve design -> Dev starts from design branch latest commit (C3 + C4) ----
	if _, err := st.TaskAction(designID, "approve"); err != nil {
		t.Fatal(err)
	}
	// Dev runs, passes verify (which checks REAL_API_DATA in web/favorites.html + api/favorites.txt), waits for merge.
	waitState(devTask.ID, "awaiting_merge")

	// Assert C3: dev workspace history contained v1 and v2 design commits before dev committed.
	histBytes, err := os.ReadFile(devLogBefore)
	if err != nil {
		t.Fatalf("read dev git log: %v", err)
	}
	hist := string(histBytes)
	if !strings.Contains(hist, v1SHA) || !strings.Contains(hist, v2SHA) {
		t.Fatalf("dev workspace history missing design commits v1=%s v2=%s:\n%s", v1SHA, v2SHA, hist)
	}

	// Assert C4: dev brief tells bot to wire real data on existing UI, not implement from prototype.
	devPromptBytes, err := os.ReadFile(devPromptLog)
	if err != nil {
		t.Fatalf("read dev prompt: %v", err)
	}
	devPrompt := string(devPromptBytes)
	for _, want := range []string{v2SHA[:7], "在已有界面上接真实数据", "不要重写界面"} {
		if !strings.Contains(devPrompt, want) {
			t.Errorf("dev prompt missing %q:\n%s", want, devPrompt)
		}
	}
	if strings.Contains(devPrompt, "按原型实现") {
		t.Errorf("dev prompt must not contain 按原型实现:\n%s", devPrompt)
	}

	// ---- Step 4: Merge dev branch only (C5) ----
	if _, err := st.TaskAction(devTask.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	waitState(devTask.ID, "done")
	cancel()

	// Design task itself must never have an integrate run.
	designRuns, _ := st.Runs(designID)
	for _, r := range designRuns {
		if r.Kind == "integrate" {
			t.Fatalf("design task must not be merged separately: %+v", designRuns)
		}
	}

	// The dev task lands squashed (spec cadora/merge-strategy): main gains one commit for it on top of the
	// unrelated main commit; design v1, v2 and the dev work are all in its content (checked below).
	// The access check may also add the .cadora skeleton commit (initSkeleton); it is not part of the task.
	var subjects []string
	for _, s := range strings.Split(run(t, tmp, "git", "--git-dir", origin, "log", "--format=%s", mainSHA+"..main"), "\n") {
		if s != "Cadora: 初始化 .cadora 骨架" {
			subjects = append(subjects, s)
		}
	}
	if len(subjects) != 2 || !strings.HasPrefix(subjects[0], devTask.ID+": ") || subjects[1] != "unrelated main commit" {
		t.Errorf("main should gain the unrelated commit and one squashed commit for %s: %q", devTask.ID, subjects)
	}
	// Single unified UI file with both v2 design (返回 button) and real data wired by dev.
	mergedUI := run(t, tmp, "git", "--git-dir", origin, "show", "main:web/favorites.html")
	if !strings.Contains(mergedUI, "收藏夹 v2") || !strings.Contains(mergedUI, "返回") || !strings.Contains(mergedUI, "REAL_API_DATA") || strings.Contains(mergedUI, "MOCK_DATA") {
		t.Fatalf("merged web/favorites.html = %q", mergedUI)
	}
	if got := run(t, tmp, "git", "--git-dir", origin, "show", "main:api/favorites.txt"); !strings.Contains(got, "favorites endpoint") {
		t.Fatalf("merged api/favorites.txt = %q", got)
	}
}
