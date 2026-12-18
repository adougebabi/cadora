package space

import (
	"context"
	"io"
	"log"
	"os"
	"path/filepath"
	"testing"
	"time"

	"cadora/internal/store"
)

func cleanupItems(names ...string) []store.CleanupItem {
	var items []store.CleanupItem
	for _, name := range names {
		items = append(items, store.CleanupItem{TaskID: "T-1", Path: name, Reason: "done"})
	}
	return items
}

func TestCleanWork(t *testing.T) {
	dir := t.TempDir()
	n := &Node{Dir: dir, Log: log.New(io.Discard, "", 0), running: map[string]context.CancelFunc{}}
	work := n.workRoot()
	for _, name := range []string{"R-1", "R-2", "R-3", "R-3-base", "R-old", "R-old-running", "R-keep"} {
		os.MkdirAll(filepath.Join(work, name, "node_modules"), 0o755)
		os.WriteFile(filepath.Join(work, name, "node_modules", "x.js"), make([]byte, 1000), 0o644)
	}
	outside := filepath.Join(dir, "outside")
	os.MkdirAll(outside, 0o755)
	os.Symlink(outside, filepath.Join(work, "link"))
	old := time.Now().Add(-8 * 24 * time.Hour)
	os.Chtimes(filepath.Join(work, "R-old"), old, old)
	os.Chtimes(filepath.Join(work, "R-old-running"), old, old)
	n.running["R-3"] = func() {}
	n.running["R-old-running"] = func() {}

	removed := n.cleanWork(context.Background(), cleanupItems("R-1", "R-2", "R-3", "R-3-base", "..", "../outside", "link", ""))
	if removed != 2 {
		t.Fatalf("removed %d", removed)
	}
	for name, want := range map[string]bool{"R-1": false, "R-2": false, "R-old": true, "R-3": true, "R-3-base": true, "R-old-running": true, "R-keep": true} {
		if _, err := os.Stat(filepath.Join(work, name)); (err == nil) != want {
			t.Errorf("%s exists=%v, want %v", name, err == nil, want)
		}
	}
	if _, err := os.Stat(outside); err != nil {
		t.Fatal("removed a directory outside work/")
	}

	os.Remove(filepath.Join(work, "link"))
	n.measureDisk()
	if w, r := n.diskUsage(); w != 5000 || r != 0 {
		t.Fatalf("disk = %d %d", w, r)
	}
}

func TestSpaceResourceReport(t *testing.T) {
	n := &Node{Dir: t.TempDir(), Log: log.New(io.Discard, "", 0)}
	report := n.detectWithDisk()
	if report.Resources.DiskBytes != nil {
		t.Fatal("unmeasured disk reported")
	}
	if diskFree(n.Dir) >= 0 && (report.DiskFreeBytes == nil || *report.DiskFreeBytes < 0) {
		t.Fatal("free disk bytes missing before directory usage was measured")
	}
	for i, name := range []string{"R-1", "R-2", "R-3", "R-4", "R-5", "cache.git"} {
		root := n.workRoot()
		if i == 5 {
			root = n.reposRoot()
		}
		path := filepath.Join(root, name)
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(path, "file"), make([]byte, i+1), 0600); err != nil {
			t.Fatal(err)
		}
	}
	n.measureDisk()
	usage := n.detectWithDisk().Resources
	if *usage.DiskBytes != 21 || len(usage.Largest) != 5 || usage.Largest[0].Path != "repos/cache.git" || usage.Largest[4].Bytes != 2 {
		t.Fatalf("usage %+v", usage)
	}
	n.running = map[string]context.CancelFunc{"R-4": func() {}}
	n.housekeepWithReport(context.Background(), cleanupItems("R-4", "R-5"), "one")
	if *n.cleanupResult.FreedBytes != 5 || *n.resources.DiskBytes != 16 || n.resources.Largest[1].Path != "work/R-4" {
		t.Fatal("incorrect removal or resource report")
	}
	n.housekeepWithReport(context.Background(), nil, "one")
	if *n.cleanupResult.FreedBytes != 5 {
		t.Fatal("duplicate request overwrote result")
	}
	n.housekeepWithReport(context.Background(), nil, "two")
	if *n.cleanupResult.FreedBytes != 0 {
		t.Fatal("no-op should report known zero")
	}
}

func TestManualCleanupIncludesDependencies(t *testing.T) {
	limit := int64(4)
	n := &Node{Dir: t.TempDir(), Cfg: &Config{DependencyCacheBytes: &limit}, Log: log.New(io.Discard, "", 0)}
	seedDependency(t, n, "old", "T-1", 6, 2*time.Hour)
	seedDependency(t, n, "recent", "T-2", 4, time.Hour)
	cleanupFile(t, filepath.Join(n.workRoot(), "R-1", "artifact"), 3)
	n.measureDisk()
	n.housekeepWithReport(t.Context(), cleanupItems("R-1"), "manual")
	if freed := n.cleanupResult.FreedBytes; freed == nil || *freed != 9 {
		t.Fatalf("expected 9 bytes from worktree and dependency cache, got %+v", n.cleanupResult)
	}
	usage := n.resources
	if usage.DependencyBytes == nil || usage.DiskBytes == nil || *usage.DiskBytes != *usage.DependencyBytes || len(usage.Largest) != 1 || usage.Largest[0].Bytes != *usage.DiskBytes {
		t.Fatalf("stale dependency usage: %+v", usage)
	}
}
