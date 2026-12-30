package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// fakePnpm downloads only what its store lacks, counts builds, and serves dist.
const fakePnpm = `#!/bin/sh
case "$1" in
install)
  while [ $# -gt 0 ]; do [ "$1" = --store-dir ] && dir=$2; shift; done
  echo "$dir" >> "$T885/stores"
  [ -e "$dir/pkg" ] || { echo x >> "$T885/downloads"; touch "$dir/pkg"; } ;;
build)
  echo x >> "$T885/builds"
  mkdir -p dist && cp src/page dist/index.html ;;
exec)
  while [ $# -gt 0 ]; do [ "$1" = --port ] && port=$2; shift; done
  cd dist && exec python3 -m http.server "$port" --bind 127.0.0.1 ;;
esac
`

// t885Env puts the fake pnpm first in PATH and returns the project's own recipe and the directory of its logs.
func t885Env(t *testing.T) (*Recipe, string) {
	t.Helper()
	raw, err := os.ReadFile("../../.cadora/recipes/verify.yaml")
	if err != nil {
		t.Fatal(err)
	}
	r, err := parseRecipe(raw)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "bin"), 0o755)
	if err := os.WriteFile(filepath.Join(dir, "bin", "pnpm"), []byte(fakePnpm), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", filepath.Join(dir, "bin")+":"+os.Getenv("PATH"))
	t.Setenv("HOME", filepath.Join(dir, "home"))
	t.Setenv("T885", dir)
	return r, dir
}

func t885Lines(dir, name string) []string {
	raw, _ := os.ReadFile(filepath.Join(dir, name))
	return strings.Fields(string(raw))
}

// Two rounds in fresh worktrees install from one store that outlives them; one that cannot be written to
// is not used.
// cadora: T-885 C1
func TestT885SetupReusesPersistentStore(t *testing.T) {
	r, dir := t885Env(t)
	readOnly := filepath.Join(dir, "file")
	os.WriteFile(readOnly, nil, 0o444)
	for i, given := range []string{filepath.Join(dir, "deps", "pnpm"), filepath.Join(readOnly, "pnpm")} {
		t.Setenv("npm_config_store_dir", given)
		os.Remove(filepath.Join(dir, "downloads"))
		os.Remove(filepath.Join(dir, "stores"))
		for range 2 {
			work := t.TempDir()
			os.Mkdir(filepath.Join(work, "web"), 0o755)
			env, broken := startEnv(context.Background(), work, &Recipe{Setup: r.Setup}, &reporter{})
			env.stop()
			if broken != nil {
				t.Fatalf("setup: %+v", broken)
			}
			if left, _ := filepath.Glob(filepath.Join(work, ".cadora-pnpm.*")); len(left) != 0 {
				t.Fatalf("runtime directory left behind: %v", left)
			}
		}
		if n := len(t885Lines(dir, "downloads")); n != 1 {
			t.Fatalf("store %d: downloaded %d times in two rounds, want once", i, n)
		}
		stores := t885Lines(dir, "stores")
		if stores[0] != stores[1] || (i == 0) != (stores[0] == given) {
			t.Fatalf("store %d: given %s, used %v", i, given, stores)
		}
	}
}

// The same front end is built once however many environments a round starts; a changed one is built again.
// cadora: T-885 C2
func TestT885PreviewBuildsSameFrontEndOnce(t *testing.T) {
	r, dir := t885Env(t)
	sv, _ := previewService(r)
	if sv.Timeout < 300 {
		t.Errorf("preview timeout %ds does not leave room for the build", sv.Timeout)
	}
	repo := filepath.Join(dir, "repo")
	write := func(name, body string) {
		p := filepath.Join(repo, name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte(body), 0o644)
	}
	commit := func() {
		bpGit(t, repo, "add", ".")
		bpGit(t, repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c")
	}
	up := func(step, want string, builds int) {
		t.Helper()
		work := filepath.Join(t.TempDir(), "w")
		bpGit(t, repo, "worktree", "add", "-q", "--detach", work, "HEAD")
		env, broken := startEnv(context.Background(), work, &Recipe{Services: []Service{sv}}, &reporter{})
		defer env.stop()
		if broken != nil {
			t.Fatalf("%s: %+v", step, broken)
		}
		if got := get(t, env.baseURL+"/"); got != want {
			t.Fatalf("%s: serves %q, want %q", step, got, want)
		}
		if n := len(t885Lines(dir, "builds")); n != builds {
			t.Fatalf("%s: %d builds, want %d", step, n, builds)
		}
	}
	write("web/src/page", "one")
	write("web/.gitignore", "dist\n")
	bpGit(t, dir, "init", "-q", "-b", "main", repo)
	commit()
	up("first", "one", 1)
	up("same commit", "one", 1)
	write("web/e2e/regression/a.mjs", "test")
	write("server.go", "package x")
	commit()
	up("only tests and backend changed", "one", 1)
	write("web/src/page", "two")
	commit()
	up("front end changed", "two", 2)
}

// A failure names the step it was in and how long each step took.
// cadora: T-885 C3
func TestT885FailureNamesStepAndTimes(t *testing.T) {
	build := `echo "cadora-phase: 前端构建"; sleep 0.3; `
	for name, tc := range map[string]struct {
		setup, start string
		timeout      int
		want         []string
	}{
		"setup": {"sleep 0.2; exit 1", "true", 5, []string{"准备步骤失败", "停在依赖准备", "依赖准备 0.", "前端构建 未开始", "服务就绪 未开始"}},
		"build": {"true", build + "exit 1", 5, []string{"提前退出", "停在前端构建", "依赖准备 0.", "前端构建 0.", "服务就绪 未开始"}},
		"ready": {"true", build + `echo "cadora-phase: 服务就绪"; sleep 30`, 2, []string{"在 2s 内没有就绪", "停在服务就绪", "依赖准备 0.", "前端构建 0.", "服务就绪（preview） 1."}},
	} {
		t.Run(name, func(t *testing.T) {
			r := &Recipe{Setup: []string{tc.setup}, Services: []Service{{Name: "preview", Site: "web/dist", Start: tc.start, Timeout: tc.timeout}}}
			env, broken := startEnv(context.Background(), t.TempDir(), r, &reporter{})
			env.stop()
			if broken == nil {
				t.Fatal("expected a failure")
			}
			for _, w := range tc.want {
				if !strings.Contains(broken.Summary, w) {
					t.Errorf("%q lacks %q", broken.Summary, w)
				}
			}
		})
	}
}

// A change and checks that do not involve the front end are judged without the preview; anything that does
// still needs it.
// cadora: T-885 C4
func TestT885BackendRoundDoesNotNeedPreview(t *testing.T) {
	f := newPrepareFixture(t)
	f.commit(map[string]string{
		flow.RecipePath: `services:
  - { name: preview, start: "touch \"$T885/started\"; exit 1", site: web/dist, timeout: 5 }
  - { name: api, start: "python3 -m http.server {{port:api}} --bind 127.0.0.1", timeout: 20 }
checks:
  - { id: loads, http: { url: / }, paths: [web/] }
  - { id: api, http: { url: "http://127.0.0.1:{{port:api}}/" } }
`,
		"probe.sh": "curl -fs \"$BASE_URL_PREVIEW/\"\n",
	})
	branch := func(name, file string) {
		f.sh(f.origin, "git checkout -qb "+name+" main && mkdir -p web && echo x > "+file+" && git add -A && git commit -qm x && git checkout -q main")
	}
	branch("cadora/T-1", "server.go")
	branch("cadora/T-2", "web/notes.txt")
	backend := model.Check{ID: "c1", Run: "test -f server.go", Criteria: []string{"C1"}}
	for name, tc := range map[string]struct {
		task   string
		checks []model.Check
		judged bool
		needed bool
	}{
		"backend":                    {task: "T-1", checks: []model.Check{backend}},
		"backend with AI criteria":   {task: "T-1", checks: []model.Check{backend}, judged: true},
		"front end changed":          {task: "T-2", checks: []model.Check{{ID: "c1", Run: "true"}}, needed: true},
		"check opens the preview":    {task: "T-1", checks: []model.Check{backend, {ID: "c2", HTTP: &model.HTTPCheck{URL: "/"}}}, needed: true},
		"check's script uses it":     {task: "T-1", checks: []model.Check{backend, {ID: "c2", Run: "sh probe.sh"}}, needed: true},
		"check works in its sources": {task: "T-1", checks: []model.Check{backend, {ID: "c2", Run: "cd web && ls"}}, needed: true},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("T885", dir)
			spec := store.RunSpec{RunID: "V-" + strings.ReplaceAll(strings.ReplaceAll(name, " ", "-"), "'", ""), TaskID: tc.task, Kind: "verify", Checks: tc.checks,
				Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/" + tc.task}}
			criteria := []model.Criterion{{ID: "C1"}}
			if tc.judged {
				spec.Criteria = append(spec.Criteria, model.Criterion{ID: "C9"})
			}
			res := f.n.verify(context.Background(), spec, newReporter(f.n, spec.RunID, nil))
			v := flow.Judge(criteria, res.Checks, false)
			if tc.needed {
				if len(v.Env) == 0 {
					t.Fatalf("the preview is needed, its failure must count: %+v", res.Checks)
				}
				return
			}
			if !v.Passed || len(v.Env) != 0 || v.Criteria[0].Status != "pass" {
				t.Fatalf("verdict %+v\nchecks %+v", v, res.Checks)
			}
			if _, err := os.Stat(filepath.Join(dir, "started")); (err == nil) != tc.judged {
				t.Fatalf("preview started: %v, want %v", err == nil, tc.judged)
			}
		})
	}
}
