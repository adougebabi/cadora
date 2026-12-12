package space

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"cadora/internal/store"
)

const defaultDependencyBytes int64 = 10 << 30

var dependencyKey = regexp.MustCompile("^[a-f0-9]{16}$")
var dependencyTask = regexp.MustCompile("^T-[0-9]+$")

type dependencyContextKey struct{}

func dependencyDir(ctx context.Context) string {
	dir, _ := ctx.Value(dependencyContextKey{}).(string)
	return dir
}

func dependencyEnv(ctx context.Context) map[string]string {
	env := map[string]string{}
	if dir := dependencyDir(ctx); dir != "" {
		env["npm_config_cache"] = filepath.Join(dir, "npm")
		env["npm_config_store_dir"] = filepath.Join(dir, "pnpm")
		env["YARN_CACHE_FOLDER"] = filepath.Join(dir, "yarn")
	}
	return env
}

func dependencyEnviron(ctx context.Context) []string {
	env := os.Environ()
	for k, v := range dependencyEnv(ctx) {
		env = append(env, k+"="+v)
	}
	return env
}

func (n *Node) dependencyRoot() string {
	return filepath.Join(n.Dir, "space", "dependencies")
}

func realDir(path string) bool {
	fi, err := os.Lstat(path)
	return err == nil && fi.IsDir()
}

// Each repository owns an independent package store. Keep its creator and last
// use outside the directory exposed to package managers.
func dependencyOwner(entry string) (string, time.Time, error) {
	marker := filepath.Join(entry, "owner")
	fi, err := os.Lstat(marker)
	if err != nil {
		return "", time.Time{}, err
	}
	if !fi.Mode().IsRegular() || fi.Size() > 32 {
		return "", time.Time{}, fmt.Errorf("invalid marker %s", marker)
	}
	raw, err := os.ReadFile(marker)
	if err != nil || !dependencyTask.Match(raw) {
		return "", time.Time{}, fmt.Errorf("invalid owner %s", marker)
	}
	return string(raw), fi.ModTime(), nil
}

func openDependency(entry, task string) error {
	root := filepath.Dir(entry)
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	if !realDir(root) {
		return fmt.Errorf("invalid cache root %s", root)
	}
	// Never adopt an existing directory without an ownership record.
	if err := os.Mkdir(entry, 0700); err == nil {
		if err := os.WriteFile(filepath.Join(entry, "owner"), []byte(task), 0600); err != nil {
			return err
		}
	} else if !os.IsExist(err) || !realDir(entry) {
		return err
	}
	if _, _, err := dependencyOwner(entry); err != nil {
		return err
	}
	data := filepath.Join(entry, "data")
	if err := os.Mkdir(data, 0700); err != nil && (!os.IsExist(err) || !realDir(data)) {
		return err
	}
	return nil
}

// Pin from before the first setup command through the last child process.
func (n *Node) useDependencies(ctx context.Context, repo, task string) (context.Context, func()) {
	noop := func() {}
	if repo == "" || !dependencyTask.MatchString(task) {
		return ctx, noop
	}
	entry, err := filepath.Abs(filepath.Join(n.dependencyRoot(), strings.TrimSuffix(store.RepoCacheName(repo), ".git")))
	if err != nil {
		return ctx, noop
	}
	lock := n.repoLock(entry)
	lock.Lock()
	defer lock.Unlock()
	if err := openDependency(entry, task); err != nil {
		n.Log.Printf("dependency cache task=%s: %v", task, err)
		return ctx, noop
	}
	n.mu.Lock()
	if n.cacheUsers == nil {
		n.cacheUsers = map[string]int{}
	}
	n.cacheUsers[entry]++
	n.mu.Unlock()
	return context.WithValue(ctx, dependencyContextKey{}, filepath.Join(entry, "data")), func() {
		lock.Lock()
		defer lock.Unlock()
		n.mu.Lock()
		n.cacheUsers[entry]--
		last := n.cacheUsers[entry] == 0
		if last {
			delete(n.cacheUsers, entry)
		}
		n.mu.Unlock()
		if !last {
			return
		}
		if realDir(entry) {
			_, _, err := dependencyOwner(entry)
			if err == nil {
				now := time.Now()
				err = os.Chtimes(filepath.Join(entry, "owner"), now, now)
			}
			if err != nil {
				n.Log.Printf("update cache use: %v", err)
			}
		}
		n.mu.Lock()
		n.cacheDirty = true
		n.mu.Unlock()
	}
}

func (n *cleanupPass) trimDependencies(periodic bool) {
	n.mu.Lock()
	dirty := n.cacheDirty
	n.cacheDirty = false
	n.mu.Unlock()
	if !periodic && !dirty {
		return
	}
	limit := defaultDependencyBytes
	if n.Cfg != nil && n.Cfg.DependencyCacheBytes != nil && *n.Cfg.DependencyCacheBytes >= 0 {
		limit = *n.Cfg.DependencyCacheBytes
	}
	root, err := filepath.Abs(n.dependencyRoot())
	if err != nil || !realDir(root) {
		return
	}
	dirs, err := os.ReadDir(root)
	if err != nil {
		n.Log.Printf("scan dependency cache: %v", err)
		return
	}
	type candidate struct {
		path, task string
		used       time.Time
		size       int64
	}
	var items []candidate
	var total int64
	for _, d := range dirs {
		if !d.IsDir() || !dependencyKey.MatchString(d.Name()) {
			continue
		}
		path := filepath.Join(root, d.Name())
		task, used, err := dependencyOwner(path)
		if err != nil {
			continue
		}
		size, err := treeBytes(filepath.Join(path, "data"))
		if err != nil {
			continue
		}
		total += size
		items = append(items, candidate{path, task, used, size})
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].used.Before(items[j].used) })
	for _, item := range items {
		if total <= limit {
			break
		}
		if n.eligibleCaches != nil && !n.eligibleCaches[item.task] {
			n.Log.Printf("cleanup skip task=%s path=%q reason=protected-or-unverified", item.task, item.path)
			continue
		}
		if item.size == 0 {
			continue
		}
		// Scanning can take time. Recheck the lease and last use under the same
		// lock as acquisition, so a new run cannot race deletion.
		lock := n.repoLock(item.path)
		lock.Lock()
		n.mu.Lock()
		busy := n.cacheUsers[item.path] > 0
		n.mu.Unlock()
		if busy {
			n.Log.Printf("cleanup skip task=%s path=%q reason=busy", item.task, item.path)
		} else if realDir(root) && realDir(item.path) {
			task, used, err := dependencyOwner(item.path)
			if err == nil && task == item.task && used.Equal(item.used) {
				reason := fmt.Sprintf("dependency-lru total_bytes=%d limit_bytes=%d", total, limit)
				if err := n.removeTree(task, item.path, reason, item.size, true); err != nil {
					n.Log.Printf("clean dependency cache: %v", err)
				} else {
					total -= item.size
				}
			}
		}
		lock.Unlock()
	}
}
