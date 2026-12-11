package space

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Run worktrees live in <data>/space/work/<run ID>. The control plane says (in the hello reply) which of
// them are no longer needed; anything older than WorkMaxAge goes regardless. Cleaning never affects a run:
// failures are only logged, and the directory of a run this space is running now is never touched.

// WorkMaxAge: worktrees older than this are removed whatever their task is doing.
var WorkMaxAge = 7 * 24 * time.Hour

// DiskEvery is how often the space measures the disk used by worktrees and repository caches.
var DiskEvery = 5 * time.Minute

// maxWorkListed caps how many worktree names one hello carries.
const maxWorkListed = 1000

func (n *Node) workRoot() string  { return filepath.Join(n.Dir, "space", "work") }
func (n *Node) reposRoot() string { return filepath.Join(n.Dir, "space", "repos") }

// workDirs lists the worktree directories this space keeps.
func (n *Node) workDirs() []string {
	entries, _ := os.ReadDir(n.workRoot())
	names := []string{}
	for _, e := range entries {
		if e.IsDir() && len(names) < maxWorkListed {
			names = append(names, e.Name())
		}
	}
	return names
}

// busy reports whether a worktree directory belongs to a run going on now (its own, its verify baseline, or
// the directory of an earlier run it reuses) or is being removed.
func (n *Node) busy(name string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	_, ok := n.running[strings.TrimSuffix(name, "-base")]
	_, taken := n.inUse[name]
	return ok || taken
}

// workPath returns the path of a worktree directory, or "" unless it is a direct child of the work root.
func (n *Node) workPath(name string) string {
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
		return ""
	}
	root, err := filepath.Abs(n.workRoot())
	if err != nil {
		return ""
	}
	p := filepath.Join(root, name)
	if rel, err := filepath.Rel(root, p); err != nil || rel != name {
		return ""
	}
	// Never follow a link out of the work root.
	if fi, err := os.Lstat(p); err != nil || !fi.IsDir() {
		return ""
	}
	return p
}

// cleanWork removes the named worktrees and those older than WorkMaxAge, then prunes the repository caches'
// worktree records. It returns how many directories it removed.
func (n *Node) cleanWork(ctx context.Context, names []string) int {
	want := map[string]bool{}
	for _, name := range names {
		want[name] = true
	}
	entries, _ := os.ReadDir(n.workRoot())
	for _, e := range entries {
		if info, err := e.Info(); err == nil && e.IsDir() && time.Since(info.ModTime()) > WorkMaxAge {
			want[e.Name()] = true
		}
	}
	removed := 0
	for name := range want {
		// The claim keeps a run from starting to reuse the directory while it is being removed.
		if n.busy(name) || !n.claim(name, cleaner) {
			continue
		}
		p := n.workPath(name)
		if p == "" {
			n.release(name, cleaner)
			continue
		}
		err := os.RemoveAll(p)
		n.release(name, cleaner)
		if err != nil {
			n.Log.Printf("clean worktree %s: %v", name, err)
			continue
		}
		n.forget(name)
		removed++
	}
	if removed > 0 {
		n.Log.Printf("removed %d worktree(s) no longer needed", removed)
		n.pruneWorktrees(ctx)
	}
	return removed
}

// pruneWorktrees drops the records of removed worktrees from this space's repository caches.
func (n *Node) pruneWorktrees(ctx context.Context) {
	caches, _ := filepath.Glob(filepath.Join(n.reposRoot(), "*.git"))
	for _, cache := range caches {
		lock := n.repoLock(cache)
		lock.Lock()
		_, err := git(ctx, cache, "worktree", "prune")
		lock.Unlock()
		if err != nil {
			n.Log.Printf("git worktree prune in %s: %v", filepath.Base(cache), err)
		}
	}
}

// repoLock is the lock that serialises clone and fetch of one repository cache.
func (n *Node) repoLock(cache string) *sync.Mutex {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.repoMu == nil {
		n.repoMu = map[string]*sync.Mutex{}
	}
	lock, ok := n.repoMu[cache]
	if !ok {
		lock = &sync.Mutex{}
		n.repoMu[cache] = lock
	}
	return lock
}

// dirSize adds up the sizes of the files under dir (links are not followed).
func dirSize(dir string) int64 {
	var total int64
	filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if info, err := d.Info(); err == nil && !d.IsDir() {
			total += info.Size()
		}
		return nil
	})
	return total
}

// diskUsage returns the last measured disk use of worktrees and repository caches.
func (n *Node) diskUsage() (work, repos int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.workBytes, n.repoBytes
}

func (n *Node) measureDisk() {
	work, repos := dirSize(n.workRoot()), dirSize(n.reposRoot())
	n.mu.Lock()
	n.workBytes, n.repoBytes, n.measured = work, repos, time.Now()
	n.mu.Unlock()
}

// housekeep cleans worktrees and refreshes the disk figures; one at a time, in the background of hello.
func (n *Node) housekeep(ctx context.Context, clean []string) {
	n.mu.Lock()
	if n.housekeeping {
		n.mu.Unlock()
		return
	}
	n.housekeeping = true
	stale := time.Since(n.measured) > DiskEvery
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		n.housekeeping = false
		n.mu.Unlock()
	}()
	if n.cleanWork(ctx, clean) > 0 || stale {
		n.measureDisk()
	}
}
