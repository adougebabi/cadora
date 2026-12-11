package space

import (
	"context"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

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
	items, branches := checkRepo(ctx, n, w)
	if w.GH {
		items = append(items, checkGH(ctx, w.Repo))
	}
	body := map[string]any{"items": items}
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

// checkRepo checks access to the repository and lists its branches (nil when it could not read them).
func checkRepo(ctx context.Context, n *Node, w store.CheckWant) ([]store.CheckItem, []string) {
	lctx, cancel := context.WithTimeout(ctx, time.Minute)
	out, err := gitBatch(lctx, "", "ls-remote", "--heads", w.Repo)
	cancel()
	if err != nil {
		return []store.CheckItem{{Key: "read", Detail: lastLines(out, err)}}, nil
	}
	branches := remoteHeads(out)
	items := []store.CheckItem{{Key: "read", OK: true}}
	if len(branches) == 0 {
		return append(items, store.CheckItem{Key: "target", Detail: "仓库是空的：先推一个 " + w.Target + " 分支（哪怕只有一个 README）"}), branches
	}
	if !contains(branches, w.Target) {
		return append(items, store.CheckItem{Key: "target", Detail: "仓库里没有 " + w.Target + " 分支"}), branches
	}
	items = append(items, store.CheckItem{Key: "target", OK: true})
	// Push: a dry run against the real remote checks write access without changing anything.
	cache, err := n.cache(ctx, w.Repo, nil)
	if err != nil {
		return append(items, store.CheckItem{Key: "push", Detail: "克隆失败：" + err.Error()}), branches
	}
	pctx, cancel := context.WithTimeout(ctx, time.Minute)
	out, err = gitBatch(pctx, cache, "push", "--dry-run", "origin", "refs/remotes/origin/"+w.Target+":refs/heads/cadora-access-check")
	cancel()
	if err != nil {
		return append(items, store.CheckItem{Key: "push", Detail: lastLines(out, err)}), branches
	}
	return append(items, store.CheckItem{Key: "push", OK: true}), branches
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
	out, err := exec.CommandContext(cctx, "gh", args...).CombinedOutput()
	if err != nil {
		return store.CheckItem{Key: "gh", Detail: lastLines(string(out), err)}
	}
	return store.CheckItem{Key: "gh", OK: true}
}

// repoHost is the host of a git URL: https://host/…, ssh://git@host/…, or git@host:owner/repo.
func repoHost(repo string) string {
	if u, err := url.Parse(repo); err == nil && u.Host != "" {
		return u.Hostname()
	}
	if at := strings.Index(repo, "@"); at >= 0 {
		rest := repo[at+1:]
		if colon := strings.Index(rest, ":"); colon > 0 {
			return rest[:colon]
		}
	}
	return ""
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
