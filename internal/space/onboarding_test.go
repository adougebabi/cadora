package space_test

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/engine"
	"cadora/internal/events"
	"cadora/internal/space"
	"cadora/internal/store"
)

// TestOnboarding: a space checks it can work on a new project (read, target branch, push, gh), a dev bot on
// an engine defined in the app (any CLI) does a task, and deleting the space stops the node.
func TestOnboarding(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	// A Node project installed with npm, with no project description (neither CLAUDE.md nor the direction file).
	os.WriteFile(filepath.Join(seedRepo, "package.json"), []byte(`{"scripts":{"dev":"vite"}}`), 0o644)
	os.WriteFile(filepath.Join(seedRepo, "package-lock.json"), []byte("{}\n"), 0o644)
	os.MkdirAll(filepath.Join(seedRepo, "src", "pages"), 0o755)
	os.WriteFile(filepath.Join(seedRepo, "src", "pages", "home.tsx"), []byte("export {}\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	// A made-up coding CLI: reads the brief from the file it is given and writes a file.
	bin := filepath.Join(tmp, "bin")
	os.MkdirAll(bin, 0o755)
	os.WriteFile(filepath.Join(bin, "fakecli"), []byte("#!/bin/sh\n[ \"$1\" = --brief ] || exit 3\nhead -n 1 \"$2\" > from-cli.md\necho \"model=$4\"\necho done\n"), 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	// The environment check takes a real screenshot: a stand-in Playwright writes the file it is given.
	os.WriteFile(filepath.Join(bin, "fakepw"), []byte("#!/bin/sh\nfor a; do last=$a; done\nprintf png > \"$last\"\n"), 0o755)
	t.Setenv("CADORA_PLAYWRIGHT", filepath.Join(bin, "fakepw"))

	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	space.HelloEvery = 200 * time.Millisecond
	defer func() { space.HelloEvery = 30 * time.Second }()
	// Keep the normal retry interval so heartbeats cannot queue another PR check
	// whose late result would clear the recheck requested by SaveSettings.
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()

	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateProject("demo", "Demo", origin, "main"); err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("demo", cfg.SpaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveCustomEngine(engine.CustomDef{Key: "fakecli", Command: "fakecli --brief {prompt_file} --model {model}"}); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	done := make(chan error, 1)
	go func() { done <- node.Run(ctx) }()

	until := func(what string, ok func() bool) {
		t.Helper()
		deadline := time.Now().Add(30 * time.Second)
		for !ok() {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s", what)
			}
			time.Sleep(100 * time.Millisecond)
		}
	}

	// Access checks: the new project defaults to pull requests, so gh is checked too.
	var checks []store.ProjectCheck
	until("the access check", func() bool {
		checks, _ = st.ProjectChecks("demo")
		return len(checks) == 1 && !checks[0].Pending
	})
	got := map[string]bool{}
	for _, it := range checks[0].Items {
		got[it.Key] = it.OK
	}
	if !got["read"] || !got["target"] || !got["push"] {
		t.Fatalf("checks = %+v", checks[0].Items)
	}
	if _, ok := got["gh"]; !ok {
		t.Fatalf("gh was not checked for a pull-request project: %+v", checks[0].Items)
	}
	// A Node project with npm: node, the browser (a real screenshot) and the host are checked too.
	if !got["browser"] || !got["node"] {
		t.Fatalf("environment checks = %+v", checks[0].Items)
	}
	if _, ok := got["host"]; !ok {
		t.Fatalf("host not checked: %+v", checks[0].Items)
	}
	if _, ok := got["pm"]; ok {
		t.Fatalf("npm comes with node, no package-manager item: %+v", checks[0].Items)
	}
	// The check also looked at the repository: no project description, npm.
	docs, err := st.DocsCheck("demo")
	if err != nil || docs.State != "missing" || docs.ClaudeMD || docs.Direction || !docs.Node || docs.PackageManager != "npm" || docs.Lockfile != "package-lock.json" {
		t.Fatalf("docs check = %+v %v", docs, err)
	}
	facts, _ := st.RepoFacts("demo")
	if !strings.Contains(strings.Join(facts.Tree, " "), "src/pages/") || !strings.Contains(facts.Files["package.json"], "vite") {
		t.Fatalf("facts = %+v", facts)
	}
	// The dry run must not have created the branch.
	if heads := run(t, tmp, "git", "--git-dir", origin, "branch", "--list"); strings.Contains(heads, "access-check") {
		t.Fatalf("the push check changed the repository: %s", heads)
	}
	// Changing the merge mode asks for a new check, without gh.
	if _, err := st.SaveSettings("demo", []byte(`{"mergeMode":"direct"}`)); err != nil {
		t.Fatal(err)
	}
	until("the second check", func() bool {
		checks, _ = st.ProjectChecks("demo")
		if checks[0].Pending {
			return false
		}
		for _, it := range checks[0].Items {
			if it.Key == "gh" {
				return false
			}
		}
		return true
	})

	// A wrong repository is reported, not hung on.
	if _, err := st.CreateProject("broken", "Broken", filepath.Join(tmp, "missing.git"), "main"); err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("broken", cfg.SpaceID)
	until("the broken project's check", func() bool {
		c, _ := st.ProjectChecks("broken")
		return len(c) == 1 && !c[0].Pending && len(c[0].Items) >= 1 && c[0].Items[0].Key == "read" && !c[0].Items[0].OK && c[0].Items[0].Detail != ""
	})
	if d, _ := st.DocsCheck("broken"); d.State != "error" || d.Detail == "" {
		t.Fatalf("docs check of a broken repository = %+v", d)
	}

	// The custom engine shows up on the space, and a bot can use it.
	until("the custom engine on the space", func() bool {
		list, _ := st.Engines()
		for _, e := range list {
			if e.Key == "fakecli" && len(e.Spaces) == 1 && e.Spaces[0].State == "ok" {
				return true
			}
		}
		return false
	})
	bot, err := st.AddBot("demo", "dev", "CLI", "fakecli")
	if err != nil {
		t.Fatal(err)
	}
	task, err := st.CreateTask("demo", store.NewTask{Title: "Say hello", Brief: "write a greeting", Bot: bot.ID})
	if err != nil {
		t.Fatal(err)
	}
	until("the dev run", func() bool {
		runs, _ := st.Runs(task.ID)
		for _, r := range runs {
			if r.Kind == "dev" && r.State == "succeeded" {
				return true
			}
		}
		return false
	})
	if err := st.DeleteCustomEngine("fakecli"); err == nil {
		t.Fatal("deleted an engine a bot still uses")
	}
	tk, _ := st.Task(task.ID)
	body := run(t, tmp, "git", "--git-dir", origin, "show", tk.Branch+":from-cli.md")
	if !strings.Contains(body, "Say hello") {
		t.Fatalf("the CLI did not get the brief: %q", body)
	}

	// Deleting the space: its node stops by itself, and the projects no longer count on it.
	if err := st.DeleteSpace(cfg.SpaceID); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, space.ErrRemoved) {
			t.Fatalf("node ended with %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the node kept running after its space was deleted")
	}
	if c, _ := st.ProjectChecks("demo"); len(c) != 0 {
		t.Fatalf("checks still list the deleted space: %+v", c)
	}
	if sps, _ := st.Spaces(); len(sps) != 0 {
		t.Fatalf("spaces = %+v", sps)
	}
}
