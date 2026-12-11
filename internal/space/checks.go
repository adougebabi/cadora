package space

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"cadora/internal/knowledge"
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
		items = append(items, checkGH(ctx, w.Repo))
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
	out, err := cmd.CombinedOutput()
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
		detail := lastLines(out, err)
		return []store.CheckItem{{Key: "read", Detail: detail}}, nil, &store.RepoFacts{Error: detail}
	}
	branches := remoteHeads(out)
	items := []store.CheckItem{{Key: "read", OK: true}}
	if len(branches) == 0 {
		return append(items, store.CheckItem{Key: "target", Detail: "仓库是空的：先推一个 " + w.Target + " 分支（哪怕只有一个 README）"}), branches, &store.RepoFacts{Empty: true}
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
		return append(items, store.CheckItem{Key: "push", Detail: lastLines(out, err)}), branches, facts
	}
	return append(items, store.CheckItem{Key: "push", OK: true}), branches, facts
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
	list, err := git(lctx, cache, "ls-tree", "-r", "--name-only", ref)
	if err != nil {
		return &store.RepoFacts{Error: "读取 " + strings.TrimPrefix(ref, "origin/") + " 分支的文件失败：" + err.Error()}
	}
	f := &store.RepoFacts{Files: map[string]string{}}
	has := map[string]bool{}
	seen := map[string]bool{}
	for _, p := range strings.Split(list, "\n") {
		if p = strings.TrimSpace(p); p == "" {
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
	f.Direction = has[knowledge.DirectionFile]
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
		body, err := git(lctx, cache, "show", ref+":"+p)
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

func checkGH(ctx context.Context, repo string) store.CheckItem {
	if _, err := exec.LookPath("gh"); err != nil {
		return store.CheckItem{Key: "gh", Detail: "这台机器上没有 gh"}
	}
	host := repoHost(repo)
	args := []string{"auth", "status"}
	if host != "" {
		args = append(args, "--hostname", host)
	}
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, "gh", args...)
	cmd.Env = ghEnv(host)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return store.CheckItem{Key: "gh", Detail: lastLines(string(out), err)}
	}
	return store.CheckItem{Key: "gh", OK: true}
}

// ghEnv is the environment for gh: GH_HOST points it at the repository's own host (a self-hosted
// GitHub Enterprise, say) instead of gh's default github.com. An unknown host leaves gh's own choice.
func ghEnv(host string) []string {
	env := os.Environ()
	if host != "" {
		env = append(env, "GH_HOST="+host)
	}
	return env
}

// repoHost is the host of a git URL: https://host/…, ssh://git@host:port/…, git@host:owner/repo,
// or host:owner/repo. It is "" for local paths and anything else it cannot read a host from.
func repoHost(repo string) string {
	repo = strings.TrimSpace(repo)
	if strings.Contains(repo, "://") {
		if u, err := url.Parse(repo); err == nil && u.Scheme != "file" {
			return strings.ToLower(u.Hostname())
		}
		return ""
	}
	// scp-like syntax: [user@]host:path, where the colon comes before any slash (git's own rule).
	colon := strings.Index(repo, ":")
	if colon <= 0 || strings.Contains(repo[:colon], "/") {
		return ""
	}
	host := repo[:colon]
	if at := strings.LastIndex(host, "@"); at >= 0 {
		host = host[at+1:]
	}
	host = strings.Trim(host, "[]")
	if host == "" {
		return ""
	}
	return strings.ToLower(host)
}

func lastLines(out string, err error) string {
	lines := []string{}
	for _, l := range strings.Split(strings.TrimSpace(out), "\n") {
		if l = strings.TrimSpace(l); l != "" {
			lines = append(lines, l)
		}
	}
	if len(lines) > 4 {
		lines = lines[len(lines)-4:]
	}
	if len(lines) == 0 {
		return err.Error()
	}
	return strings.Join(lines, "\n")
}
