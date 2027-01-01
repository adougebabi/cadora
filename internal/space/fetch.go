package space

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"syscall"
	"time"
)

// Limits of one try of a transfer from the origin; variables so tests can shorten them. A first clone
// moves the whole history, so it gets much longer. len(fetchRetryWaits)+1 is the number of tries.
var (
	fetchTimeout    = 3 * time.Minute
	cloneTimeout    = 20 * time.Minute
	fetchRetryWaits = []time.Duration{5 * time.Second, 20 * time.Second}
)

// Over HTTP(S), drop a connection that moves less than 1000 bytes/s for a minute. Other transports
// ignore these. They go with the one command (git -c) and are never written to a config file.
var httpStallConfig = []string{"-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60"}

// permanentFetchError wins over networkFetchError: git often ends a refused request with the same
// "RPC failed" or "hung up" line as a broken connection.
var permanentFetchError = regexp.MustCompile(`(?i)authentication failed|could not read (username|password)|permission denied|access denied|` +
	`host key verification failed|too many authentication failures|terminal prompts disabled|` +
	`repository not found|repository '[^\n]*' not found|does not appear to be a git repository|repository '[^\n]*' does not exist|` +
	`(RPC failed; HTTP|requested URL returned error:) (401|403|404|410)\b`)

var networkFetchError = regexp.MustCompile(`(?i)early EOF|RPC failed|GnuTLS (recv|send) error|gnutls_handshake\(\) failed|` +
	`TLS connection was non-properly terminated|was not closed cleanly|HTTP/?2 (stream|framing layer)|(recv|send) failure|SSL_ERROR_SYSCALL|unexpected eof while reading|` +
	`could not resolve (host|proxy)|temporary failure in name resolution|` +
	`connection (was )?reset|connection timed out|operation timed out|connection refused|connection closed by|operation too slow|` +
	`failed to connect to|couldn't connect to server|network is unreachable|no route to host|` +
	`empty reply from server|transfer closed with|unexpected disconnect|the remote end hung up unexpectedly|` +
	`requested URL returned error: (408|429|5\d\d)\b`)

// fetchOrigin fetches from the origin, see retryRemote.
// A push from a sibling worktree can advance a shared tracking ref while
// fetch is transferring objects. Retry once with a fresh snapshot of the refs.
func fetchOrigin(ctx context.Context, dir string, rep *reporter, args ...string) error {
	args = append([]string{"fetch", "-q"}, args...)
	relocked := false
	return retryRemote(ctx, "拉取 origin ", fetchTimeout, rep, func(ctx context.Context, conf []string) (string, error) {
		out, err := gitRemote(ctx, dir, conf, args...)
		if err != nil && ctx.Err() == nil && !relocked && strings.Contains(out, "cannot lock ref 'refs/remotes/origin/") {
			relocked = true
			out, err = gitRemote(ctx, dir, conf, args...)
		}
		return out, err
	})
}

// cloneBare makes the first bare clone of url at dir. A failed try leaves nothing there: a half-made
// directory would pass for a usable cache.
func cloneBare(ctx context.Context, url, dir string, rep *reporter) error {
	return retryRemote(ctx, "克隆仓库", cloneTimeout, rep, func(ctx context.Context, conf []string) (string, error) {
		out, err := gitRemote(ctx, "", conf, "clone", "-q", "--bare", url, dir)
		if err != nil {
			os.RemoveAll(dir)
		}
		return out, err
	})
}

// retryRemote runs one transfer, each try under its own limit. A network error or a try that hit the limit
// is tried again after a pause, over HTTP/1.1; any other error, or the end of ctx, stops at once.
func retryRemote(ctx context.Context, what string, limit time.Duration, rep *reporter, run func(ctx context.Context, conf []string) (string, error)) error {
	conf := httpStallConfig
	var took []string
	for {
		start := time.Now()
		tctx, cancel := context.WithTimeout(ctx, limit)
		out, err := run(tctx, conf)
		timedOut := tctx.Err() != nil
		cancel()
		if err == nil {
			return nil
		}
		spent := time.Since(start).Round(100 * time.Millisecond).String()
		if ctx.Err() != nil {
			return fmt.Errorf("运行已停止，%s没有完成（第 %d 次，已用 %s）：%w", what, len(took)+1, spent, ctx.Err())
		}
		if permanentFetchError.MatchString(out) || (!timedOut && !networkFetchError.MatchString(out)) {
			if len(took) == 0 {
				return err
			}
			took = append(took, spent)
			return triesError(took, err)
		}
		if timedOut {
			err = fmt.Errorf("超过单次时限 %s，已停止：%w", limit, err)
		}
		took = append(took, spent)
		if len(took) > len(fetchRetryWaits) {
			return triesError(took, err)
		}
		wait := fetchRetryWaits[len(took)-1]
		if rep != nil {
			rep.log(fmt.Sprintf("%s第 %d 次失败（用时 %s），%s 后重试：%s", what, len(took), spent, wait, oneLine(err.Error())))
		}
		if !sleepCtx(ctx, wait) {
			return fmt.Errorf("运行已停止，不再重试%s（已试 %d 次，最后一次错误：%v）：%w", what, len(took), err, ctx.Err())
		}
		conf = append(httpStallConfig[:len(httpStallConfig):len(httpStallConfig)], "-c", "http.version=HTTP/1.1")
	}
}

func triesError(took []string, last error) error {
	each := make([]string, len(took))
	for i, d := range took {
		each[i] = fmt.Sprintf("第 %d 次 %s", i+1, d)
	}
	return fmt.Errorf("共试了 %d 次（%s），最后一次错误：%w", len(took), strings.Join(each, "，"), last)
}

// gitRemote runs one git command that talks to the origin. Git leaves the transfer to children
// (git-remote-https, ssh, index-pack) that hold the output pipe and outlive a killed parent, so it gets a
// session of its own and the whole group is stopped. TERM first: git then removes its lock files.
func gitRemote(ctx context.Context, dir string, conf []string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append(conf[:len(conf):len(conf)], args...)...)
	cmd.Dir = dir
	// The errors are matched by their English text.
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Cancel = func() error {
		if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM); errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		} else {
			return err
		}
	}
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.CombinedOutput()
	if ctx.Err() != nil && cmd.Process != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) // whoever ignored TERM
	}
	if errors.Is(err, exec.ErrWaitDelay) {
		err = nil // git itself succeeded; a leftover child held the pipe
	}
	if err != nil {
		return string(out), fmt.Errorf("git %s: %v: %s", args[0], err, strings.TrimSpace(string(out)))
	}
	return string(out), nil
}
