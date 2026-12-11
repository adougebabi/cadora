package space

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/store"
)

// A rework dev run of a task that lands on the same space reuses the working directory of the task's
// previous dev run instead of a new worktree, so dependencies (node_modules …) and build output stay:
// uncommitted changes are thrown away and the directory is moved to the latest commit of the task branch.
// If anything about that fails the run falls back to a new worktree.
//
// The space keeps a record of which directory belongs to which task and which runs used it, in
// <data>/space/reuse.json (readable for troubleshooting). Hello reports directory → run using it now, so
// the control plane judges a reused directory by that run and does not clean it as an old run's leftover.

// workRecord is one reusable working directory.
type workRecord struct {
	Dir     string    `json:"dir"` // directory name under <data>/space/work
	Task    string    `json:"task"`
	Project string    `json:"project,omitempty"`
	Repo    string    `json:"repo"`
	Branch  string    `json:"branch"`
	Runs    []string  `json:"runs"` // the dev runs that used it, oldest first
	Updated time.Time `json:"updated"`
	// Prepared fingerprints prepare.yaml and the lock files the last successful preparation ran with.
	Prepared string `json:"prepared,omitempty"`
}

func (r workRecord) lastRun() string {
	if len(r.Runs) == 0 {
		return r.Dir
	}
	return r.Runs[len(r.Runs)-1]
}

func (n *Node) reusePath() string { return filepath.Join(n.Dir, "space", "reuse.json") }

// loadReuse reads the record; the caller holds n.recMu.
func (n *Node) loadReuse() []workRecord {
	raw, err := os.ReadFile(n.reusePath())
	if err != nil {
		return nil
	}
	var list []workRecord
	if err := json.Unmarshal(raw, &list); err != nil {
		n.Log.Printf("read %s: %v", n.reusePath(), err)
		return nil
	}
	return list
}

// saveReuse writes the record; the caller holds n.recMu.
func (n *Node) saveReuse(list []workRecord) {
	if list == nil {
		list = []workRecord{}
	}
	raw, _ := json.MarshalIndent(list, "", "  ")
	tmp := n.reusePath() + ".tmp"
	if err := os.MkdirAll(filepath.Dir(tmp), 0o700); err == nil {
		if err = os.WriteFile(tmp, raw, 0o600); err == nil {
			err = os.Rename(tmp, n.reusePath())
		}
		if err == nil {
			return
		}
		n.Log.Printf("write %s: %v", n.reusePath(), err)
	}
}

// reusable returns the task's recorded working directory for this repository, if it still exists.
func (n *Node) reusable(task, repo string) (workRecord, bool) {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	for _, r := range n.loadReuse() {
		if r.Task == task && r.Repo == repo {
			if n.workPath(r.Dir) == "" {
				return workRecord{}, false
			}
			return r, true
		}
	}
	return workRecord{}, false
}

// remember records rec as the task's working directory (replacing any other for the same task and repo).
func (n *Node) remember(rec workRecord) {
	rec.Updated = time.Now()
	n.recMu.Lock()
	defer n.recMu.Unlock()
	list := []workRecord{rec}
	for _, r := range n.loadReuse() {
		if r.Dir != rec.Dir && !(r.Task == rec.Task && r.Repo == rec.Repo) {
			list = append(list, r)
		}
	}
	n.saveReuse(list)
}

// forget drops the record of a directory (it was removed, or can no longer be reused).
func (n *Node) forget(dir string) {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	list := n.loadReuse()
	kept := list[:0]
	for _, r := range list {
		if r.Dir != dir {
			kept = append(kept, r)
		}
	}
	if len(kept) != len(list) {
		n.saveReuse(kept)
	}
}

// reuseMap is what hello reports: reused directory → the run using it now.
func (n *Node) reuseMap() map[string]string {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	out := map[string]string{}
	for _, r := range n.loadReuse() {
		if last := r.lastRun(); last != r.Dir {
			out[r.Dir] = last
		}
	}
	return out
}

// tookOver returns the run whose working directory runID continues in (set up by reuseWork), or "" when
// runID got a directory of its own.
func (n *Node) tookOver(runID string) string {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	for _, r := range n.loadReuse() {
		for i, id := range r.Runs {
			if id == runID && i > 0 {
				return r.Runs[i-1]
			}
		}
	}
	return ""
}

// claim marks a working directory as taken by owner (a run, or the cleaner). It fails when a run going on
// now uses the directory or someone else has claimed it.
func (n *Node) claim(dir, owner string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if _, ok := n.running[strings.TrimSuffix(dir, "-base")]; ok && strings.TrimSuffix(dir, "-base") != owner {
		return false
	}
	if cur, ok := n.inUse[dir]; ok && cur != owner {
		return false
	}
	if n.inUse == nil {
		n.inUse = map[string]string{}
	}
	n.inUse[dir] = owner
	return true
}

// cleaner is the claim owner while cleanWork removes a directory.
const cleaner = "\x00clean"

// release releases one directory claimed by owner.
func (n *Node) release(dir, owner string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.inUse[dir] == owner {
		delete(n.inUse, dir)
	}
}

// unclaim releases every directory claimed by owner.
func (n *Node) unclaim(owner string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for dir, o := range n.inUse {
		if o == owner {
			delete(n.inUse, dir)
		}
	}
}

// reuseWork tries to set up the task's previous working directory for this dev run: no run may be using
// it, it must be a worktree of this repository cache, and it ends up on the task branch at base with no
// uncommitted changes (ignored files such as node_modules and build output stay). It returns the
// directory, or "" when the run should get a new worktree.
func (n *Node) reuseWork(ctx context.Context, cache string, spec store.RunSpec, base string, rep *reporter) string {
	rec, ok := n.reusable(spec.TaskID, spec.Repo.URL)
	if !ok {
		return ""
	}
	fallback := func(why string) string {
		rep.log(fmt.Sprintf("没法复用上次的工作目录 %s（%s），改为新建", rec.Dir, why))
		n.unclaim(spec.RunID)
		return ""
	}
	if !n.claim(rec.Dir, spec.RunID) {
		return fallback("还有运行在用它")
	}
	work := n.workPath(rec.Dir)
	if work == "" {
		n.forget(rec.Dir)
		return fallback("目录不在了")
	}
	if common, err := git(ctx, work, "rev-parse", "--path-format=absolute", "--git-common-dir"); err != nil || !sameDir(strings.TrimSpace(common), cache) {
		n.forget(rec.Dir)
		return fallback("不是这个仓库的工作区")
	}
	// Drop whatever the previous run left half done, then its uncommitted changes.
	for _, op := range []string{"rebase", "merge", "cherry-pick", "revert", "am"} {
		git(ctx, work, op, "--abort")
	}
	if _, err := git(ctx, work, "reset", "-q", "--hard"); err != nil {
		n.forget(rec.Dir)
		return fallback(err.Error())
	}
	// Another kept worktree may still have the branch; this directory takes it.
	n.releaseBranch(ctx, cache, spec.Repo.Branch)
	if _, err := git(ctx, work, "checkout", "-q", "-f", "-B", spec.Repo.Branch, base); err != nil {
		n.forget(rec.Dir)
		return fallback("更新到任务分支失败：" + err.Error())
	}
	if _, err := git(ctx, work, "clean", "-fdq"); err != nil {
		n.forget(rec.Dir)
		return fallback(err.Error())
	}
	if head, err := git(ctx, work, "rev-parse", "HEAD"); err != nil || strings.TrimSpace(head) != base {
		n.forget(rec.Dir)
		return fallback("没能停在任务分支最新提交上")
	}
	now := time.Now()
	os.Chtimes(work, now, now) // not "old" for the age limit any more
	previous := rec.lastRun()
	rec.Runs = append(rec.Runs, spec.RunID)
	rec.Branch, rec.Project = spec.Repo.Branch, spec.ProjectID
	n.remember(rec)
	rep.log(fmt.Sprintf("复用工作目录 %s（任务 %s，上次运行 %s）：已清掉未提交改动并更新到 %s @ %s，依赖与编译产物保留",
		rec.Dir, spec.TaskID, previous, spec.Repo.Branch, base[:min(7, len(base))]))
	n.Log.Printf("%s: reusing worktree %s of %s (previous run %s)", spec.RunID, rec.Dir, spec.TaskID, previous)
	return work
}

func sameDir(a, b string) bool {
	a, _ = filepath.Abs(a)
	b, _ = filepath.Abs(b)
	ra, err1 := filepath.EvalSymlinks(a)
	rb, err2 := filepath.EvalSymlinks(b)
	if err1 != nil || err2 != nil {
		return filepath.Clean(a) == filepath.Clean(b)
	}
	return ra == rb
}
