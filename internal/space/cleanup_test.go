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
