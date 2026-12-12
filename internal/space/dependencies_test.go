package space

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

func cleanupFile(t *testing.T, path string, size int64) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := f.Truncate(size); err != nil {
		t.Fatal(err)
	}
}

func checkCleanupPath(t *testing.T, path string, exists bool) {
	t.Helper()
	_, err := os.Lstat(path)
	if exists && err != nil || !exists && !os.IsNotExist(err) {
		t.Fatalf("expected exists=%v for %s, stat: %v", exists, path, err)
	}
}

func TestArtifactCleanup(t *testing.T) {
	var audit bytes.Buffer
	n := &Node{Dir: t.TempDir(), Log: log.New(&audit, "", 0), running: map[string]context.CancelFunc{"R-2": func() {}}}
	for _, id := range []string{"R-1", "R-2", "R-3"} {
		for _, name := range []string{"node_modules", "web/dist", ".cache", "web/.vite"} {
			cleanupFile(t, filepath.Join(n.workRoot(), id, name, "artifact"), 1<<20)
		}
	}
	path := filepath.Join(n.workRoot(), "R-1")
	outside := filepath.Join(n.Dir, "other")
	cleanupFile(t, outside, 99)
	if err := os.Symlink(outside, filepath.Join(path, ".cache", "link")); err != nil {
		t.Fatal(err)
	}
	items := append(cleanupItems("R-1", "R-2"), store.CleanupItem{Path: "R-3", Reason: "done"})
	n.housekeep(t.Context(), items)
	checkCleanupPath(t, path, false)
	checkCleanupPath(t, outside, true)
	for _, id := range []string{"R-2", "R-3"} {
		checkCleanupPath(t, filepath.Join(n.workRoot(), id, "node_modules", "artifact"), true)
	}
	if !strings.Contains(audit.String(), fmt.Sprintf("task=T-1 path=%q reason=done", path)) || !strings.Contains(audit.String(), "freed_bytes=4194304") {
		t.Fatal(audit.String())
	}
}

func seedDependency(t *testing.T, n *Node, repo, task string, size int64, age time.Duration) string {
	t.Helper()
	ctx, release := n.useDependencies(t.Context(), repo, task)
	data := dependencyDir(ctx)
	if data == "" {
		t.Fatal("missing cache")
	}
	cleanupFile(t, filepath.Join(data, "npm", "blob"), size)
	release()
	entry := filepath.Dir(data)
	used := time.Now().Add(-age)
	if err := os.Chtimes(filepath.Join(entry, "owner"), used, used); err != nil {
		t.Fatal(err)
	}
	return entry
}

func TestDependencyLRU(t *testing.T) {
	var audit bytes.Buffer
	limit := int64(8 << 20)
	n := &Node{Dir: t.TempDir(), Cfg: &Config{DependencyCacheBytes: &limit}, Log: log.New(&audit, "", 0)}
	recent := seedDependency(t, n, "a", "T-1", 8<<20, 4*time.Hour)
	second := seedDependency(t, n, "b", "T-2", 4<<20, 2*time.Hour)
	oldest := seedDependency(t, n, "c", "T-3", 2<<20, 3*time.Hour)
	_, release := n.useDependencies(t.Context(), "a", "T-4")
	release()
	unknown := filepath.Join(n.dependencyRoot(), "0123456789abcdef", "data", "blob")
	cleanupFile(t, unknown, 32<<20)
	n.housekeep(t.Context(), nil)
	checkCleanupPath(t, recent, true)
	checkCleanupPath(t, oldest, false)
	checkCleanupPath(t, second, false)
	checkCleanupPath(t, unknown, true)
	out := audit.String()
	first := strings.Index(out, "task=T-3 path=")
	if !strings.Contains(out, "summary entries=2 freed_bytes=6291456") || first < 0 || first >= strings.Index(out, "task=T-2 path=") || !strings.Contains(out, "freed_bytes=2097152") || !strings.Contains(out, "freed_bytes=4194304") {
		t.Fatal(out)
	}
}

func TestDependencyInUse(t *testing.T) {
	var audit bytes.Buffer
	limit := int64(0)
	n := &Node{Dir: t.TempDir(), Cfg: &Config{DependencyCacheBytes: &limit}, Log: log.New(&audit, "", 0)}
	pinned := seedDependency(t, n, "a", "T-1", 8<<20, 3*time.Hour)
	idle := seedDependency(t, n, "b", "T-2", 4<<20, time.Hour)
	_, one := n.useDependencies(t.Context(), "a", "T-3")
	_, two := n.useDependencies(t.Context(), "a", "T-4")
	one()
	n.housekeep(t.Context(), nil)
	checkCleanupPath(t, pinned, true)
	checkCleanupPath(t, idle, false)
	two()
	n.housekeep(t.Context(), nil)
	checkCleanupPath(t, pinned, false)
}

func TestDependencyDefault(t *testing.T) {
	var audit bytes.Buffer
	n := &Node{Dir: t.TempDir(), Cfg: &Config{}, Log: log.New(&audit, "", 0)}
	old := seedDependency(t, n, "a", "T-1", 1<<20, time.Hour)
	newPath := seedDependency(t, n, "b", "T-2", defaultDependencyBytes, time.Minute)
	n.housekeep(t.Context(), nil)
	checkCleanupPath(t, old, false)
	checkCleanupPath(t, newPath, true)
}

func TestDependencyPrepare(t *testing.T) {
	f := newPrepareFixture(t)
	f.commit(map[string]string{".cadora/recipes/prepare.yaml": `setup:
  - mkdir -p "$npm_config_cache" "$npm_config_store_dir" "$YARN_CACHE_FOLDER"
  - echo test > "$npm_config_cache/blob"
`})
	res, out, _ := f.run("R-1")
	if res.Outcome != "succeeded" {
		t.Fatalf("%+v %s", res, out)
	}
	ctx, release := f.n.useDependencies(t.Context(), f.origin, "T-2")
	defer release()
	for _, path := range []string{"npm/blob", "pnpm", "yarn"} {
		checkCleanupPath(t, filepath.Join(dependencyDir(ctx), path), true)
	}
}
