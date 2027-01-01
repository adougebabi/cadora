package space

import (
	"context"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/store"
)

func bpGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func get(t *testing.T, url string) string {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

func TestBasePreview(t *testing.T) {
	tmp := t.TempDir()
	n := &Node{Dir: tmp}
	url := "https://example.org/demo.git"
	seed := filepath.Join(tmp, "seed")
	os.MkdirAll(seed, 0o755)
	bpGit(t, seed, "init", "-q", "-b", "main")
	os.WriteFile(filepath.Join(seed, "page.html"), []byte("before-v1"), 0o644)
	bpGit(t, seed, "add", ".")
	bpGit(t, seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init")
	bare := filepath.Join(n.reposRoot(), store.RepoCacheName(url))
	os.MkdirAll(filepath.Dir(bare), 0o755)
	if out, err := exec.Command("git", "clone", "-q", "--bare", seed, bare).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	bpGit(t, bare, "update-ref", "refs/remotes/origin/main", bpGit(t, seed, "rev-parse", "HEAD"))

	builds := filepath.Join(tmp, "builds")
	recipe := &Recipe{Services: []Service{{Name: "preview", Site: "out", Health: "/", Timeout: 30,
		Start: `echo x >> ` + builds + ` && mkdir -p out && cp page.html out/index.html && cd out && exec python3 -m http.server {{port}} --bind 127.0.0.1`}}}
	spec := store.RunSpec{Repo: store.RepoSpec{URL: url, Target: "main"}}
	t.Run("setup-failures", func(t *testing.T) {
		// Packages go to the repository's persistent store, which outlives the build.
		deps := filepath.Join(tmp, "deps")
		os.MkdirAll(filepath.Join(deps, "pnpm"), 0o755)
		ctx := context.WithValue(context.Background(), dependencyContextKey{}, deps)
		for _, raw := range []string{"Permission denied", "ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK", "ETIMEDOUT"} {
			setup := `test -d "$XDG_RUNTIME_DIR" && touch "$npm_config_store_dir/probe" && printf '%s\n' '` + raw + `' >&2; exit 1`
			broken := &Recipe{Setup: []string{setup}, Services: recipe.Services}
			addr, stop, err := n.basePreview(ctx, spec, broken, &reporter{})
			stop()
			if addr != "" || err == nil || !strings.Contains(err.Error(), raw) {
				t.Fatalf("setup failure: addr=%q err=%v, want %q", addr, err, raw)
			}
			if stores, _ := filepath.Glob(filepath.Join(n.basePreviewRoot(), ".cadora-run.*")); len(stores) != 0 {
				t.Fatalf("temporary runtime directory was not cleaned up: %v", stores)
			}
			if _, err := os.Stat(filepath.Join(deps, "pnpm", "probe")); err != nil {
				t.Fatalf("setup did not use the persistent store: %v", err)
			}
		}
		badRef := spec
		badRef.Repo.Target = "missing"
		if _, _, err := n.basePreview(context.Background(), badRef, recipe, &reporter{}); err == nil || !strings.Contains(err.Error(), "fatal:") {
			t.Fatalf("missing base ref: %v", err)
		}
	})
	t.Run("serves-cached-before-preview", func(t *testing.T) {
		for round := 1; round <= 2; round++ {
			addr, stop, err := n.basePreview(context.Background(), spec, recipe, &reporter{})
			if addr == "" || err != nil {
				t.Fatalf("round %d: no before preview: %v", round, err)
			}
			defer stop()
			if got := get(t, addr+"/"); got != "before-v1" {
				t.Fatalf("round %d: / = %q", round, got)
			}
			if got := get(t, addr+"/p/cadora/group"); got != "before-v1" {
				t.Fatalf("client route not served index.html: %q", got)
			}
		}
		if raw, _ := os.ReadFile(builds); strings.Count(string(raw), "x") != 1 {
			t.Fatalf("built %d times for one target commit", strings.Count(string(raw), "x"))
		}
	})
	if addr, _, err := n.basePreview(context.Background(), spec, &Recipe{}, &reporter{}); addr != "" || err != nil {
		t.Fatalf("recipe without a site service: addr=%q err=%v", addr, err)
	}
}

func TestVisualBriefUsesPrebuiltBefore(t *testing.T) {
	if b := visualBrief("/out", "C1", true, false); !strings.Contains(b, "$"+beforeURLEnv) || strings.Contains(b, "git archive") {
		t.Fatalf("prebuilt brief: %s", b)
	}
	if b := visualBrief("/out", "C1", false, false); !strings.Contains(b, "git archive") {
		t.Fatalf("fallback brief: %s", b)
	}
	if b := visualBrief("/out", "C1", false, true); !strings.Contains(b, "环境问题") || strings.Contains(b, "git archive") {
		t.Fatalf("unavailable before brief: %s", b)
	}
	if !visualURL("http://127.0.0.1:4555/#/p/x", "/#/p/x", true, map[string]string{beforeURLEnv: "http://127.0.0.1:4555", "BASE_URL": "http://127.0.0.1:4000"}) {
		t.Fatal("a before image at BEFORE_URL must be accepted")
	}
}
