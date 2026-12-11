// Package onboard holds what a space needs to start working on a project: reading the repository
// address (which host gh must talk to) and the custom engine commands offered as examples in settings.
package onboard

import (
	"context"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"cadora/internal/store"
)

// RepoHost is the host of a git URL: https://host/…, ssh://git@host:port/…, git@host:owner/repo,
// or host:owner/repo. It is "" for local paths and anything else it cannot read a host from.
func RepoHost(repo string) string {
	repo = strings.TrimSpace(repo)
	if strings.Contains(repo, "://") {
		if u, err := url.Parse(repo); err == nil && u.Scheme != "file" {
			return strings.ToLower(u.Hostname())
		}
		return ""
	}
	// scp-like syntax: [user@]host:path, where the colon comes before any slash (git's own rule).
	colon := strings.Index(repo, ":")
	if open := strings.Index(repo, "@["); open >= 0 && open < colon || strings.HasPrefix(repo, "[") {
		// a bracketed IPv6 host: [user@][::1]:path
		if end := strings.Index(repo, "]:"); end > 0 {
			colon = end + 1
		}
	}
	if colon <= 0 || strings.Contains(repo[:colon], "/") {
		return ""
	}
	host := repo[:colon]
	if at := strings.LastIndex(host, "@"); at >= 0 {
		host = host[at+1:]
	}
	return strings.ToLower(strings.Trim(host, "[]"))
}

// GHEnv is the environment for gh: GH_HOST points it at the repository's own host (a self-hosted
// GitHub Enterprise, say) instead of gh's default github.com. An unknown host leaves gh's own choice.
func GHEnv(host string) []string {
	env := os.Environ()
	if host != "" {
		env = append(env, "GH_HOST="+host)
	}
	return env
}

// GHCommand is gh with args, run against the host of repo.
func GHCommand(ctx context.Context, repo string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, "gh", args...)
	cmd.Env = GHEnv(RepoHost(repo))
	return cmd
}

// CheckGH checks that gh is installed and signed in to the repository's host.
func CheckGH(ctx context.Context, repo string) store.CheckItem {
	if _, err := exec.LookPath("gh"); err != nil {
		return store.CheckItem{Key: "gh", Detail: "这台机器上没有 gh"}
	}
	args := []string{"auth", "status"}
	if host := RepoHost(repo); host != "" {
		args = append(args, "--hostname", host)
	}
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := GHCommand(cctx, repo, args...).CombinedOutput()
	if err != nil {
		return store.CheckItem{Key: "gh", Detail: LastLines(string(out), err)}
	}
	return store.CheckItem{Key: "gh", OK: true}
}

// LastLines is the last few non-empty lines of a command's output, or err when there are none.
func LastLines(out string, err error) string {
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
