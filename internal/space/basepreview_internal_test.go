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

// The target branch's site is built once per commit and served for "before" screenshots; client routes get
// index.html.
func TestBasePreviewBuildsOncePerTargetCommit(t *testing.T) {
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
	for round := 1; round <= 2; round++ {
		addr, stop := n.basePreview(context.Background(), spec, recipe, &reporter{})
		if addr == "" {
			t.Fatalf("round %d: no before preview", round)
		}
		if got := get(t, addr+"/"); got != "before-v1" {
			t.Fatalf("round %d: / = %q", round, got)
		}
		if got := get(t, addr+"/p/cadora/group"); got != "before-v1" {
			t.Fatalf("client route not served index.html: %q", got)
		}
		stop()
	}
	if raw, _ := os.ReadFile(builds); strings.Count(string(raw), "x") != 1 {
		t.Fatalf("built %d times for one target commit", strings.Count(string(raw), "x"))
	}
	if addr, _ := n.basePreview(context.Background(), spec, &Recipe{}, &reporter{}); addr != "" {
		t.Fatal("a recipe without a site service has no before preview")
	}
}

func TestVisualBriefUsesPrebuiltBefore(t *testing.T) {
	if b := visualBrief("/out", "C1", true); !strings.Contains(b, "$"+beforeURLEnv) || strings.Contains(b, "git archive") {
		t.Fatalf("prebuilt brief: %s", b)
	}
	if b := visualBrief("/out", "C1"); !strings.Contains(b, "git archive") {
		t.Fatalf("fallback brief: %s", b)
	}
	if !visualURL("http://127.0.0.1:4555/#/p/x", "/#/p/x", true, map[string]string{beforeURLEnv: "http://127.0.0.1:4555", "BASE_URL": "http://127.0.0.1:4000"}) {
		t.Fatal("a before image at BEFORE_URL must be accepted")
	}
}
