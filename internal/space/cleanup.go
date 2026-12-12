package space

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"cadora/internal/brand"
	"cadora/internal/store"
)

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
		if e.IsDir() {
			names = append(names, e.Name())
		}
	}
	return n.reportBatch(names, &n.workOffset)
}

// Rotate through large inventories so long-lived tasks cannot hide later entries.
func (n *Node) reportBatch(names []string, offset *int) []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	if *offset >= len(names) {
		*offset = 0
	}
	start := *offset
	*offset = min(start+maxWorkListed, len(names))
	return names[start:*offset]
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

// Periodically report local task branches as well, so cleanup retries after
// a failed git command and covers caches left by older versions.
func (n *Node) branchTasks(ctx context.Context) []string {
	n.mu.Lock()
	stale := time.Since(n.measured) > DiskEvery
	n.mu.Unlock()
	if !stale {
		return nil
	}
	caches, _ := filepath.Glob(filepath.Join(n.reposRoot(), "*.git"))
	var tasks []string
	prefix := "refs/heads/" + brand.BranchPrefix
	for _, cache := range caches {
		out, err := git(ctx, cache, "for-each-ref", "--format=%(refname)", prefix)
		if err != nil {
			continue
		}
		for _, ref := range strings.Fields(out) {
			if task, ok := strings.CutPrefix(ref, prefix); ok && strings.HasPrefix(task, "T-") && len(task) <= 32 {
				tasks = append(tasks, task)
			}
		}
	}
	return n.reportBatch(tasks, &n.branchOffset)
}

func (n *Node) cleanWork(ctx context.Context, items []store.CleanupItem) int {
	removed := 0
	branches := map[string]store.CleanupItem{}
	blocked := map[string]bool{}
	for _, item := range items {
		name := item.Path
		if item.Branch == brand.BranchPrefix+item.TaskID && filepath.Base(item.Cache) == item.Cache && strings.HasSuffix(item.Cache, ".git") {
			branches[item.TaskID] = item
		}
		if strings.HasPrefix(name, "refs/heads/") {
			continue
		}
		if n.busy(name) || !n.claim(name, cleaner) {
			blocked[item.TaskID] = true
			continue
		}
		p := n.workPath(name)
		if p != "" {
			n.Log.Printf("cleanup task=%s path=%q reason=%s", item.TaskID, p, item.Reason)
			if err := os.RemoveAll(p); err != nil {
				blocked[item.TaskID] = true
				n.Log.Printf("clean worktree %s: %v", name, err)
			} else {
				n.forget(name)
				removed++
			}
		}
		n.release(name, cleaner)
	}
	if removed > 0 || len(branches) > 0 {
		// A prior cleanup may have stopped between directory removal and pruning.
		n.pruneWorktrees(ctx)
	}
	for id, item := range branches {
		if blocked[id] {
			continue
		}
		cache := filepath.Join(n.reposRoot(), item.Cache)
		if fi, err := os.Lstat(cache); err != nil || !fi.IsDir() {
			continue
		}
		lock := n.repoLock(cache)
		lock.Lock()
		ref := "refs/heads/" + item.Branch
		if _, err := git(ctx, cache, "show-ref", "--verify", "--quiet", ref); err == nil {
			n.Log.Printf("cleanup task=%s path=%q reason=%s", id, filepath.Join(cache, ref), item.Reason)
			if _, err := git(ctx, cache, "branch", "-D", "--", item.Branch); err != nil {
				n.Log.Printf("clean branch %s: %v", item.Branch, err)
			}
		}
		lock.Unlock()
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
func (n *Node) housekeep(ctx context.Context, clean []store.CleanupItem) {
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
