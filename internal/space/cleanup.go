package space

import (
	"cmp"
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/brand"
	"cadora/internal/model"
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
	_, ok := n.running[strings.TrimSuffix(strings.TrimSuffix(name, "-base"), "-investigation")]
	_, taken := n.inUse[name]
	return ok || taken
}

// workPath returns the path of a worktree directory, or "" unless it is a direct child of the work root.
func (n *Node) workPath(name string) string {
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
		return ""
	}
	root, err := filepath.Abs(n.workRoot())
	if err != nil || !realDir(root) {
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
	caches, _ := filepath.Glob(filepath.Join(n.reposRoot(), "*.git"))
	var tasks []string
	prefix := "refs/heads/" + brand.BranchPrefix
	for _, cache := range caches {
		out, err := git(ctx, cache, "for-each-ref", "--format=%(refname)", prefix)
		if err != nil {
			n.Log.Printf("scan branches %s: %v", cache, err)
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
	return (&cleanupPass{Node: n}).cleanWork(ctx, items)
}

type cleanupPass struct {
	*Node
	results        map[string]store.CleanupTotals
	eligibleCaches map[string]bool
}

func (n *cleanupPass) record(task string, delta store.CleanupTotals) {
	if n.results == nil {
		n.results = map[string]store.CleanupTotals{}
	}
	total := n.results[task]
	total.Add(delta)
	n.results[task] = total
}

func (n *cleanupPass) cleanWork(ctx context.Context, items []store.CleanupItem) int {
	removed := 0
	branches := map[string]store.CleanupItem{}
	blocked := map[string]bool{}
	for _, item := range items {
		if item.TaskID == "" {
			continue
		}
		name := item.Path
		if item.Branch == brand.BranchPrefix+item.TaskID && filepath.Base(item.Cache) == item.Cache && strings.HasSuffix(item.Cache, ".git") {
			branches[item.TaskID] = item
		}
		if strings.HasPrefix(name, "refs/heads/") {
			continue
		}
		if n.busy(name) || !n.claim(name, cleaner) {
			blocked[item.TaskID] = true
			n.Log.Printf("cleanup skip task=%s path=%q reason=busy", item.TaskID, name)
			continue
		}
		p := n.workPath(name)
		if p != "" {
			size, err := treeBytes(p)
			if err != nil {
				size = -1
			}
			if err := n.removeTree(item.TaskID, p, item.Reason, size, false); err != nil {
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
			} else {
				n.record(id, store.CleanupTotals{Branches: 1})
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

// repoLock serialises operations on one cache without blocking unrelated repositories.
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

func usedMemory() *int64 {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return nil
	}
	total, avail := int64(-1), int64(-1)
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) != 3 || f[2] != "kB" || (f[0] != "MemTotal:" && f[0] != "MemAvailable:") {
			continue
		}
		kb, err := strconv.ParseInt(f[1], 10, 64)
		if err != nil {
			return nil
		}
		if f[0] == "MemTotal:" {
			total = kb
		} else {
			avail = kb
		}
	}
	if total <= 0 || avail < 0 || avail > total {
		return nil
	}
	used := (total - avail) * 1024
	return &used
}

// dirSize adds up the sizes of the files under dir (links are not followed).
func dirSize(dir string) int64 {
	size, _ := treeBytes(dir)
	return size
}

func treeBytes(dir string) (int64, error) {
	var total int64
	// Keep partial totals for disk reporting if another run changes the tree.
	var firstErr error
	filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			var info fs.FileInfo
			info, err = d.Info()
			if err == nil {
				total += info.Size()
			}
		}
		if firstErr == nil {
			firstErr = err
		}
		return nil
	})
	return total, firstErr
}

// Report logical file bytes. A partial walk or deletion cannot give a reliable count.
func (n *cleanupPass) removeTree(task, path, reason string, size int64, cache bool) error {
	n.Log.Printf("cleanup task=%s path=%q reason=%s", task, path, reason)
	err := os.RemoveAll(path)

	freed := "未知"
	if size >= 0 && err == nil {
		freed = strconv.FormatInt(size, 10)
	}
	if err == nil {
		delta := store.CleanupTotals{Bytes: max(size, 0), Unknown: size < 0}
		if cache {
			delta.Caches = 1
		} else {
			delta.Directories = 1
		}
		n.record(task, delta)
	}
	n.Log.Printf("cleanup complete task=%s entry=%q freed_bytes=%s", task, filepath.Base(path), freed)
	return err
}

func measureRoot(root string, paths *[]model.SpacePath) (int64, error) {
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	var total int64
	for _, entry := range entries {
		size, err := treeBytes(filepath.Join(root, entry.Name()))
		if err != nil {
			return 0, err
		}
		total += size
		*paths = append(*paths, model.SpacePath{Path: filepath.Base(root) + "/" + entry.Name(), Bytes: size})
	}
	return total, nil
}

// diskUsage returns the last measured disk use of worktrees and repository caches.
func (n *Node) diskUsage() (work, repos int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.workBytes, n.repoBytes
}

func (n *Node) measureDisk() {
	paths := []model.SpacePath{}
	work, we := measureRoot(n.workRoot(), &paths)
	repos, re := measureRoot(n.reposRoot(), &paths)
	usage := model.SpaceResources{}
	deps, de := measureRoot(n.dependencyRoot(), &paths)
	if we == nil && re == nil && de == nil {
		total := work + repos + deps
		usage.DependencyBytes = &deps
		usage.DiskBytes = &total
		slices.SortStableFunc(paths, func(a, b model.SpacePath) int { return cmp.Compare(b.Bytes, a.Bytes) })
		usage.Largest = slices.Clone(paths[:min(5, len(paths))])
	}
	n.mu.Lock()
	n.resources = usage
	n.workBytes, n.repoBytes, n.measured = work, repos, time.Now()
	n.mu.Unlock()
}

func (n *Node) housekeep(ctx context.Context, clean []store.CleanupItem) {
	n.housekeepWithReport(ctx, clean, "")
}

func (n *Node) housekeepWithReport(ctx context.Context, clean []store.CleanupItem, id string) {
	(&cleanupPass{Node: n}).housekeepWithReport(ctx, clean, id, nil)
}

func (pass *cleanupPass) housekeep(ctx context.Context, clean []store.CleanupItem) {
	pass.housekeepWithReport(ctx, clean, "", nil)
}

func (pass *cleanupPass) housekeepWithReport(ctx context.Context, clean []store.CleanupItem, id string, before func()) {
	pass.mu.Lock()
	if pass.housekeeping || (id != "" && pass.cleanupResult != nil && pass.cleanupResult.ID == id) {
		pass.mu.Unlock()
		return
	}
	pass.housekeeping = true
	first := pass.measured.IsZero()
	stale := time.Since(pass.measured) > DiskEvery
	pass.mu.Unlock()
	if before != nil {
		before()
	}
	removed := pass.cleanWork(ctx, clean)
	pass.trimDependencies(stale || id != "")
	if stale || id != "" {
		pass.reclaimVerifyCache(ctx, firstNonEmptyStr(pass.proc, "/proc"))
	}
	var sum store.CleanupTotals
	for _, r := range pass.results {
		sum.Add(r)
	}
	unknown := sum.Unknown || (sum.Directories+sum.Caches == 0 && sum.Processes+sum.Branches > 0)
	freed := strconv.FormatInt(sum.Bytes, 10)
	if unknown {
		freed = "未知"
	}
	pass.Log.Printf("cleanup summary entries=%d freed_bytes=%s processes=%d directories=%d branches=%d caches=%d", sum.Entries(), freed, sum.Processes, sum.Directories, sum.Branches, sum.Caches)
	if removed > 0 || stale || sum.Branches > 0 || sum.Caches > 0 || id != "" {
		pass.measureDisk()
	}
	pass.mu.Lock()
	pass.housekeeping = false
	if id != "" {
		pass.cleanupResult = &store.CleanupResult{ID: id}
		if !unknown {
			freed := sum.Bytes
			pass.cleanupResult.FreedBytes = &freed
		}
	}
	pass.mu.Unlock()
	if id != "" || first {
		pass.requestReport()
	}
}

func (n *Node) requestReport() {
	select {
	case n.reportReady <- struct{}{}:
	default:
	}
}
