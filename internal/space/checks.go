package space

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"cadora/internal/flow"
	"cadora/internal/knowledge"
	"cadora/internal/onboard"
	"cadora/internal/store"
)

// checkProject checks that this machine can work on a project: read the repository, find the target branch,
// push to it, and (when changes merge through pull requests) use the GitHub CLI. It reports what it found.
func (n *Node) checkProject(parent context.Context, w store.CheckWant) {
	n.mu.Lock()
	if n.checking == nil {
		n.checking = map[string]bool{}
	}
	if n.checking[w.ProjectID] {
		n.mu.Unlock()
		return
	}
	n.checking[w.ProjectID] = true
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		delete(n.checking, w.ProjectID)
		n.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(parent, 15*time.Minute)
	defer cancel()
	items, branches, facts := checkRepo(ctx, n, w)
	if w.GH {
		items = append(items, onboard.CheckGH(ctx, w.Repo))
	}
	// The machine itself: tools, browser, temp dir and disk (only once the repository could be read).
	if facts != nil && facts.Error == "" && !facts.Empty {
		items = append(items, n.envItems(ctx, facts)...)
		facts.CheckExecutables = checkExecutables(ctx, os.Getenv("PATH"))
	}
	body := map[string]any{"items": items, "facts": facts}
	if branches != nil {
		body["branches"] = branches
	}
	if _, err := n.call(ctx, "POST", "/projects/"+w.ProjectID+"/checks", body, nil); err != nil {
		n.Log.Printf("check %s: %v", w.ProjectID, err)
	}
}

// gitBatch runs git without ever waiting for a password or a host key confirmation.
func gitBatch(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_SSH_COMMAND="+sshBatch())
	// ssh may leave a process behind that holds the output open (ControlPersist, or a dead connection after the
	// timeout killed git): without this the check never returns, and the project is never checked again.
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.CombinedOutput()
	if errors.Is(err, exec.ErrWaitDelay) { // git itself succeeded
		err = nil
	}
	return string(out), err
}

// sshBatch keeps the person's own ssh command and options and adds BatchMode.
func sshBatch() string {
	base := os.Getenv("GIT_SSH_COMMAND")
	if base == "" {
		base = "ssh"
	}
	return base + " -o BatchMode=yes"
}

// checkRepo checks access to the repository, lists its branches (nil when it could not read them) and
// reports what it saw in the target branch (facts carry the error when it got no further).
func checkRepo(ctx context.Context, n *Node, w store.CheckWant) ([]store.CheckItem, []string, *store.RepoFacts) {
	lctx, cancel := context.WithTimeout(ctx, time.Minute)
	out, err := gitBatch(lctx, "", "ls-remote", "--heads", w.Repo)
	cancel()
	if err != nil {
		detail := onboard.LastLines(out, err)
		return []store.CheckItem{{Key: "read", Detail: detail}}, nil, &store.RepoFacts{Error: detail}
	}
	branches := remoteHeads(out)
	items := []store.CheckItem{{Key: "read", OK: true}}
	if len(branches) == 0 {
		detail := "先在仓库里创建分支"
		if w.Target != "" {
			detail = "仓库是空的：先推一个 " + w.Target + " 分支（哪怕只有一个 README）"
		}
		return append(items, store.CheckItem{Key: "target", Detail: detail}), branches, &store.RepoFacts{Empty: true}
	}
	if w.Target == "" {
		detail := "请在项目设置里选择目标分支"
		return append(items, store.CheckItem{Key: "target", Detail: detail}), branches, &store.RepoFacts{Error: detail}
	}
	if !contains(branches, w.Target) {
		detail := "仓库里没有 " + w.Target + " 分支"
		return append(items, store.CheckItem{Key: "target", Detail: detail}), branches, &store.RepoFacts{Error: detail}
	}
	items = append(items, store.CheckItem{Key: "target", OK: true})
	// Push: a dry run against the real remote checks write access without changing anything.
	cache, err := n.cache(ctx, w.Repo, nil)
	if err != nil {
		detail := "克隆失败：" + err.Error()
		return append(items, store.CheckItem{Key: "push", Detail: detail}), branches, &store.RepoFacts{Error: detail}
	}
	facts := lookAtRepo(ctx, cache, "origin/"+w.Target)
	pctx, cancel := context.WithTimeout(ctx, time.Minute)
	out, err = gitBatch(pctx, cache, "push", "--dry-run", "origin", "refs/remotes/origin/"+w.Target+":refs/heads/cadora-access-check")
	cancel()
	if err != nil {
		skeleton := store.CheckItem{Key: SkeletonCheckKey, Advisory: true, Detail: "这台机器没有仓库的推送权限，没创建 " + knowledge.Dir + " 骨架（骨架本身不影响接入）；修好上面的推送权限后重新检查会自动补上"}
		return append(items, store.CheckItem{Key: "push", Detail: onboard.LastLines(out, err)}, skeleton), branches, facts
	}
	// A repository without the knowledge skeleton gets one on the target branch (once; see initSkeleton).
	return append(items, store.CheckItem{Key: "push", OK: true}, initSkeleton(ctx, cache, w.Target)), branches, facts
}

// remoteHeads reads branch names from `git ls-remote --heads` output ("<sha>\trefs/heads/<name>" lines).
func remoteHeads(out string) []string {
	heads := []string{}
	for _, line := range strings.Split(out, "\n") {
		_, ref, ok := strings.Cut(strings.TrimSpace(line), "\t")
		if name, isHead := strings.CutPrefix(ref, "refs/heads/"); ok && isHead && name != "" {
			heads = append(heads, name)
		}
	}
	return heads
}

// factFiles are the files worth showing PM when it drafts a project description (in this order).
var factFiles = []string{"README.md", "readme.md", "README", "package.json", "go.mod", "pyproject.toml", "requirements.txt", "Cargo.toml", "Gemfile", "pom.xml", "build.gradle", "Makefile", "Dockerfile", "docker-compose.yml", "tsconfig.json", "pnpm-workspace.yaml"}

// lockfiles tell how a Node project installs its dependencies.
var lockfiles = []struct{ file, manager string }{
	{"pnpm-lock.yaml", "pnpm"}, {"yarn.lock", "yarn"}, {"bun.lockb", "bun"}, {"bun.lock", "bun"}, {"package-lock.json", "npm"}, {"npm-shrinkwrap.json", "npm"},
}

// lookAtRepo reads, at ref in a bare cache, whether the repository describes itself (CLAUDE.md or the
// direction file), how a Node project installs dependencies, the layout and a few telling files.
func lookAtRepo(ctx context.Context, cache, ref string) *store.RepoFacts {
	lctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	head, err := git(lctx, cache, "rev-parse", "--verify", ref)
	if err != nil {
		return &store.RepoFacts{Error: "读取 " + strings.TrimPrefix(ref, "origin/") + " 分支失败：" + err.Error()}
	}
	head = strings.TrimSpace(head)
	list, err := git(lctx, cache, "ls-tree", "-rz", "--name-only", head)
	if err != nil {
		return &store.RepoFacts{Error: "读取 " + strings.TrimPrefix(ref, "origin/") + " 分支的文件失败：" + err.Error()}
	}
	paths := strings.Split(strings.TrimSuffix(list, "\x00"), "\x00")
	f := &store.RepoFacts{Files: map[string]string{}, Target: strings.TrimPrefix(ref, "origin/"), TargetHead: head}
	if raw, err := json.Marshal(paths); err == nil && len(raw) <= store.RepositoryPathsMaxBytes {
		f.RepositoryPaths = paths
	}
	has := map[string]bool{}
	seen := map[string]bool{}
	for _, p := range paths {
		if p == "" {
			continue
		}
		has[p] = true
		// Top level and one level below; directories end with "/".
		parts := strings.SplitN(p, "/", 3)
		entries := []string{parts[0]}
		if len(parts) > 1 {
			entries = []string{parts[0] + "/", parts[0] + "/" + parts[1]}
			if len(parts) > 2 {
				entries[1] += "/"
			}
		}
		for _, e := range entries {
			if !seen[e] && len(f.Tree) < 300 {
				seen[e] = true
				f.Tree = append(f.Tree, e)
			}
		}
	}
	if len(has) == 0 {
		f.Empty = true
		return f
	}
	f.ClaudeMD = has["CLAUDE.md"] || has[".claude/CLAUDE.md"]
	// The untouched skeleton direction does not describe the project yet: PM may still offer to draft one.
	if has[knowledge.DirectionFile] {
		body, err := git(lctx, cache, "show", head+":"+knowledge.DirectionFile)
		f.Direction = err != nil || !directionUnfilled(body)
	}
	if has[flow.RecipePath] {
		f.VerifyRecipe = true
		if body, err := git(lctx, cache, "show", head+":"+flow.RecipePath); err == nil {
			f.PreviewService = recipeHasPreviewService([]byte(body))
		}
	}
	if has["package.json"] {
		f.Node = true
		for _, l := range lockfiles {
			if has[l.file] {
				f.PackageManager, f.Lockfile = l.manager, l.file
				break
			}
		}
	}
	for _, p := range factFiles {
		if !has[p] || len(f.Files) >= 10 {
			continue
		}
		body, err := git(lctx, cache, "show", head+":"+p)
		if err != nil {
			continue
		}
		if r := []rune(body); len(r) > 6000 {
			body = string(r[:6000])
		}
		f.Files[p] = body
	}
	if f.Node && f.PackageManager == "" {
		// No lockfile: the packageManager field says, else npm is what installs it.
		f.PackageManager = "npm"
		if m := packageManagerField(f.Files["package.json"]); m != "" {
			f.PackageManager = m
		}
	}
	return f
}

func packageManagerField(pkg string) string {
	var v struct {
		PackageManager string `json:"packageManager"`
	}
	if json.Unmarshal([]byte(pkg), &v) != nil || v.PackageManager == "" {
		return ""
	}
	name, _, _ := strings.Cut(v.PackageManager, "@")
	return strings.ToLower(name)
}

// recipeHasPreviewService reports whether verify.yaml defines at least one service with a start command.
func recipeHasPreviewService(raw []byte) bool {
	var r Recipe
	if yaml.Unmarshal(raw, &r) != nil {
		return false
	}
	for _, sv := range r.Services {
		if strings.TrimSpace(sv.Start) != "" {
			return true
		}
	}
	return false
}

// directionUnfilled reports whether the direction file is still the skeleton exactly as initSkeleton wrote it.
func directionUnfilled(body string) bool {
	return strings.TrimSpace(strings.ReplaceAll(body, "\r\n", "\n")) == strings.TrimSpace(SkeletonDirection)
}
