package space

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// t957Git stands in for git: it logs each clone and fetch, plays the scripted failure for that try
// (step-1, step-2, …; the last one repeats with step-all) and hands everything else to the real git.
const t957Git = `#!/bin/sh
case " $* " in
*" $T957_CMD "*)
  echo "$*" >> "$T957/calls"
  n=$(wc -l < "$T957/calls" | tr -d ' ')
  s="$T957/step-$n"; [ -e "$s" ] || s="$T957/step-all"
  [ ! -e "$s" ] || . "$s" ;;
esac
exec "$T957_GIT" "$@"
`

// A child that keeps the output pipe open and ignores TERM, as a stuck git-remote-https may.
const t957Hang = `sh -c 'trap "" TERM; echo $$ > "$T957/child"; while :; do sleep 0.1; done' &
wait
exit 1
`

func t957Fail(msg string) string { return "cat >&2 <<'X'\n" + msg + "\nX\nexit 128\n" }

type t957 struct {
	t           *testing.T
	dir, origin string
	n           *Node
}

// newT957 has a cached origin with one commit the cache lacks, and short waits.
func newT957(t *testing.T, command string) *t957 {
	t.Helper()
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	f := &t957{t: t, dir: t.TempDir(), origin: t.TempDir(), n: &Node{Dir: t.TempDir()}}
	gitT(t, f.origin, "init", "-q", "-b", "main")
	commitFile(t, f.origin, "file", "base", "base")
	if command == "fetch" {
		if _, err := f.n.cache(t.Context(), f.origin, nil); err != nil {
			t.Fatal(err)
		}
		commitFile(t, f.origin, "file", "next", "next")
	}
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte(t957Git), 0o755); err != nil {
		t.Fatal(err)
	}
	global := filepath.Join(f.dir, "gitconfig")
	os.WriteFile(global, []byte("[user]\n\tname = t\n"), 0o644)
	for k, v := range map[string]string{"T957": f.dir, "T957_CMD": command, "T957_GIT": real, "GIT_CONFIG_GLOBAL": global,
		"PATH": bin + ":" + os.Getenv("PATH")} {
		t.Setenv(k, v)
	}
	oldFetch, oldClone, oldWaits := fetchTimeout, cloneTimeout, fetchRetryWaits
	t.Cleanup(func() { fetchTimeout, cloneTimeout, fetchRetryWaits = oldFetch, oldClone, oldWaits })
	fetchRetryWaits = []time.Duration{10 * time.Millisecond, 10 * time.Millisecond}
	return f
}

func (f *t957) step(n, script string) {
	f.t.Helper()
	if err := os.WriteFile(filepath.Join(f.dir, "step-"+n), []byte(script), 0o644); err != nil {
		f.t.Fatal(err)
	}
}

func (f *t957) calls() []string {
	raw, _ := os.ReadFile(filepath.Join(f.dir, "calls"))
	return strings.Split(strings.TrimSpace(string(raw)), "\n")
}

func (f *t957) upToDate(cache string) {
	f.t.Helper()
	if got, want := gitT(f.t, cache, "rev-parse", "refs/remotes/origin/main"), gitT(f.t, f.origin, "rev-parse", "HEAD"); got != want {
		f.t.Fatalf("origin/main = %s, want %s", got, want)
	}
}

// childGone: the stuck transfer child does not outlive the stopped try.
func (f *t957) childGone() {
	f.t.Helper()
	raw, err := os.ReadFile(filepath.Join(f.dir, "child"))
	if err != nil {
		f.t.Fatal(err)
	}
	pid, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
	for range 100 {
		if stat, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat"); err == nil && strings.Contains(string(stat), ") Z ") {
			return // killed, only waiting for init to reap it
		}
		if syscall.Kill(pid, 0) != nil {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	f.t.Fatalf("transfer child %d still runs", pid)
}

// cadora: T-957 C1
// cadora: T-957 C6
func TestT957NetworkErrorIsRetried(t *testing.T) {
	for _, msg := range []string{
		"fatal: early EOF",
		"error: RPC failed; curl 56 GnuTLS recv error (-9): Error decoding the received TLS packet.",
		"error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly: CANCEL (err 8)",
		"fatal: unable to access 'https://x/': HTTP/2 stream error",
		"fatal: unable to access 'https://x/': HTTP/2 stream 1 was reset",
		"fatal: unable to access 'https://x/': Error in the HTTP2 framing layer",
		"fatal: unable to access 'https://x/': Stream error in the HTTP/2 framing layer",
		"fatal: unable to access 'https://x/': GnuTLS send error (-10): The specified session has been invalidated for some reason.",
		"fatal: unable to access 'https://x/': Send failure: Broken pipe",
		"fatal: unable to access 'https://x/': GnuTLS recv error (-110): The TLS connection was non-properly terminated.",
		"fatal: unable to access 'https://x/': Could not resolve host: x",
		"fatal: unable to access 'https://x/': Recv failure: Connection reset by peer",
		"ssh: connect to host x port 22: Connection timed out\nfatal: Could not read from remote repository.",
		"fatal: unable to access 'https://x/': Operation too slow. Less than 1000 bytes/sec transferred the last 60 seconds",
		"fatal: unable to access 'https://x/': The requested URL returned error: 502",
	} {
		t.Run(msg, func(t *testing.T) {
			f := newT957(t, "fetch")
			f.step("1", t957Fail(msg))
			before, _ := os.ReadFile(os.Getenv("GIT_CONFIG_GLOBAL"))
			rep := newReporter(f.n, "R-1", nil)
			cache, err := f.n.cache(t.Context(), f.origin, rep)
			if err != nil {
				t.Fatal(err)
			}
			f.upToDate(cache)
			calls := f.calls()
			if len(calls) != 2 {
				t.Fatalf("fetched %d times, want 2: %q", len(calls), calls)
			}
			for i, c := range calls {
				if !strings.Contains(c, "-c http.lowSpeedLimit=") || !strings.Contains(c, "-c http.lowSpeedTime=") ||
					strings.Contains(c, "-c http.version=HTTP/1.1") != (i > 0) {
					t.Errorf("try %d: %s", i+1, c)
				}
			}
			if len(rep.buf) != 1 || !strings.Contains(rep.buf[0].Text, "第 1 次失败") {
				t.Errorf("run log = %+v", rep.buf)
			}
			after, _ := os.ReadFile(os.Getenv("GIT_CONFIG_GLOBAL"))
			local, err := os.ReadFile(filepath.Join(cache, "config"))
			if err != nil || string(after) != string(before) || strings.Contains(string(local), "[http") {
				t.Errorf("config changed: %v\nglobal %s\nlocal %s", err, after, local)
			}
		})
	}
}

// cadora: T-957 C2
func TestT957StuckFetchIsStoppedAndRetried(t *testing.T) {
	f := newT957(t, "fetch")
	fetchTimeout = time.Second
	f.step("1", t957Hang)
	start := time.Now()
	cache, err := f.n.cache(t.Context(), f.origin, nil)
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 15*time.Second {
		t.Fatalf("took %s", d)
	}
	f.upToDate(cache)
	f.childGone()
}

// cadora: T-957 C3
func TestT957PermanentErrorIsNotRetried(t *testing.T) {
	for _, msg := range []string{
		"fatal: Authentication failed for 'https://x/'",
		"fatal: could not read Username for 'https://x': terminal prompts disabled",
		"git@x: Permission denied (publickey).\nfatal: Could not read from remote repository.",
		"remote: Repository not found.\nfatal: repository 'https://x/' not found",
		"ERROR: Repository not found.\nfatal: the remote end hung up unexpectedly",
		"error: RPC failed; HTTP 403 curl 22 The requested URL returned error: 403\nfatal: the remote end hung up unexpectedly",
		"fatal: couldn't find remote ref refs/heads/x",
	} {
		t.Run(msg, func(t *testing.T) {
			f := newT957(t, "fetch")
			f.step("all", t957Fail(msg))
			_, err := f.n.cache(t.Context(), f.origin, nil)
			if err == nil || !strings.Contains(err.Error(), msg) {
				t.Fatalf("err = %v", err)
			}
			if calls := f.calls(); len(calls) != 1 {
				t.Fatalf("fetched %d times, want once", len(calls))
			}
		})
	}
}

// cadora: T-957 C4
func TestT957CancelStopsAtOnce(t *testing.T) {
	for name, script := range map[string]string{"while fetching": t957Hang, "while waiting": t957Fail("fatal: early EOF")} {
		t.Run(name, func(t *testing.T) {
			f := newT957(t, "fetch")
			fetchRetryWaits = []time.Duration{time.Minute, time.Minute}
			f.step("all", script)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var stopped time.Time
			time.AfterFunc(time.Second, func() { stopped = time.Now(); cancel() })
			_, err := f.n.cache(ctx, f.origin, nil)
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("err = %v", err)
			}
			if d := time.Since(stopped); d > 8*time.Second {
				t.Fatalf("stopped %s after the cancel", d)
			}
			if calls := f.calls(); len(calls) != 1 {
				t.Fatalf("fetched %d times, want once", len(calls))
			}
			if script == t957Hang {
				f.childGone()
			}
		})
	}
}

// cadora: T-957 C5
func TestT957ExhaustedRetriesAreReported(t *testing.T) {
	f := newT957(t, "fetch")
	f.step("all", t957Fail("fatal: early EOF"))
	f.step("3", t957Fail("fatal: unable to access 'https://x/': Could not resolve host: x"))
	_, err := f.n.cache(t.Context(), f.origin, nil)
	if err == nil {
		t.Fatal("no error")
	}
	for _, want := range []string{"拉取 origin 失败", "共试了 3 次", "第 1 次 ", "第 2 次 ", "第 3 次 ", "最后一次错误", "Could not resolve host: x"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("%q lacks %q", err, want)
		}
	}
	if calls := f.calls(); len(calls) != 3 {
		t.Fatalf("fetched %d times, want 3", len(calls))
	}
}

// The first clone is retried too, under its own longer limit, and a failed one leaves no half-made cache.
func TestT957CloneHasItsOwnLimit(t *testing.T) {
	if cloneTimeout <= fetchTimeout {
		t.Fatalf("clone limit %s is not above the fetch limit %s", cloneTimeout, fetchTimeout)
	}
	f := newT957(t, "clone")
	cloneTimeout = time.Second
	half := `for d; do :; done; mkdir -p "$d"; `
	f.step("1", half+t957Hang)
	f.step("2", half+t957Fail("fatal: early EOF"))
	cache, err := f.n.cache(t.Context(), f.origin, nil)
	if err != nil {
		t.Fatal(err)
	}
	f.upToDate(cache)
	if local, _ := os.ReadFile(filepath.Join(cache, "config")); strings.Contains(string(local), "[http") {
		t.Errorf("cache config has http settings:\n%s", local)
	}

	f = newT957(t, "clone")
	f.step("all", half+t957Fail("fatal: early EOF"))
	_, err = f.n.cache(t.Context(), f.origin, nil)
	if err == nil || !strings.Contains(err.Error(), "共试了 3 次") {
		t.Fatalf("err = %v", err)
	}
	if left, _ := filepath.Glob(filepath.Join(f.n.reposRoot(), "*")); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
}
