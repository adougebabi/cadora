package space

import (
	"context"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Task outputs — screenshots, logs, patches, throwaway check scripts — are evidence about a run, not part
// of the project. Committed, they stay in the repository's history for good, whatever project it is. Three
// layers keep them out of every project Cadora works on:
//   - every engine run gets a directory outside the repository for them (EvidenceDirEnv), and the briefs
//     say to put them there;
//   - the project's forbidden paths go into the repository's info/exclude, so neither the executor's own
//     commits (git add -A) nor a plain `git add` by the agent can pick up untracked files there;
//   - the merge check refuses a branch that adds or changes files under them (targetSync.checkForbidden).

// EvidenceDirEnv names, for the engine, the run's directory for outputs that must not be committed.
const EvidenceDirEnv = "CADORA_EVIDENCE_DIR"

// defaultForbiddenPaths applies when the project's recipe does not set forbidden_paths.
var defaultForbiddenPaths = []string{"artifacts/"}

// forbiddenPaths reads the project's forbidden paths from the recipe on the target branch (never from the
// task branch: the agent must not be able to lift the rule its work is judged by). No recipe, an unreadable
// one, or no forbidden_paths key: the defaults. An empty list turns the guard off.
func forbiddenPaths(ctx context.Context, work, target string) []string {
	r, ok, err := loadRecipe(ctx, work, target)
	if err != nil || !ok || r.ForbiddenPaths == nil {
		return defaultForbiddenPaths
	}
	return cleanForbidden(r.ForbiddenPaths)
}

// cleanForbidden keeps repository-relative paths ("docs/screenshots/", "out.log"), dropping empty entries,
// absolute or parent-relative ones and duplicates. A trailing slash (a directory) is kept.
func cleanForbidden(in []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, p := range in {
		p = strings.TrimSpace(filepath.ToSlash(p))
		dir := strings.HasSuffix(p, "/")
		if slices.Contains(strings.Split(p, "/"), "..") {
			continue
		}
		p = strings.TrimPrefix(path.Clean("/"+p), "/")
		if p == "" || strings.HasPrefix(p, ".git/") || p == ".git" {
			continue
		}
		if dir {
			p += "/"
		}
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

const (
	excludeBegin = "# >>> cadora: task outputs, never committed (managed by the space; edit forbidden_paths in the recipe instead)"
	excludeEnd   = "# <<< cadora"
)

// excludeMu serialises edits of info/exclude: runs of the same repository share one.
var excludeMu sync.Mutex

// excludeOutputs writes the project's forbidden paths into the repository's info/exclude (shared by all its
// worktrees), replacing the block an earlier run wrote. Files the project already tracks there are not
// affected: changing those is for the merge check to refuse.
func excludeOutputs(ctx context.Context, work, target string, rep *reporter) {
	paths := forbiddenPaths(ctx, work, target)
	common, err := git(ctx, work, "rev-parse", "--git-common-dir")
	if err != nil {
		return
	}
	common = strings.TrimSpace(common)
	if !filepath.IsAbs(common) {
		common = filepath.Join(work, common)
	}
	file := filepath.Join(common, "info", "exclude")

	excludeMu.Lock()
	defer excludeMu.Unlock()
	old, _ := os.ReadFile(file)
	next := withExcludeBlock(string(old), paths)
	if next == string(old) {
		return
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err == nil {
		tmp := file + ".cadora-tmp"
		if err = os.WriteFile(tmp, []byte(next), 0o644); err == nil {
			err = os.Rename(tmp, file)
		}
		if err != nil && rep != nil {
			rep.log("写入 info/exclude 失败，任务产物可能被提交：" + err.Error())
		}
	}
}

// withExcludeBlock returns content with the managed block replaced by one for paths (anchored at the
// repository root), or removed when there are none.
func withExcludeBlock(content string, paths []string) string {
	var kept []string
	in := false
	for _, line := range strings.Split(content, "\n") {
		switch {
		case line == excludeBegin:
			in = true
		case line == excludeEnd && in:
			in = false
		case !in:
			kept = append(kept, line)
		}
	}
	out := strings.TrimRight(strings.Join(kept, "\n"), "\n")
	if len(paths) > 0 {
		if out != "" {
			out += "\n"
		}
		out += excludeBegin + "\n"
		for _, p := range paths {
			out += "/" + p + "\n"
		}
		out += excludeEnd
	}
	if out != "" {
		out += "\n"
	}
	return out
}

// evidenceDir is the run's directory for outputs that must not be committed, created on demand.
func (n *Node) evidenceDir(runID string) string {
	dir := filepath.Join(n.runDir(runID), "evidence")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return ""
	}
	return dir
}
