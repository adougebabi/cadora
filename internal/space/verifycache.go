package space

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"cadora/internal/store"
)

// Verification caches: the recipe builds each real backend in ~/.cache/cadora-verify/<port> (program and
// data) and runs Go tests with GOTMPDIR=~/.cache/cadora-gotmp. Nothing reads an instance's directory after it
// ends (the next one on that port starts by emptying it), and a killed go command leaves its go-build
// directory behind. Both are removed once nothing uses them; anything uncertain is kept.

// goBuildAge is how long a go-build directory must be untouched before it counts as left behind.
const goBuildAge = time.Hour

// removing marks a directory that was taken out of use and is being deleted (or was, when the space stopped).
const removing = ".removing"

var (
	verifyInstanceDir = regexp.MustCompile(`^[0-9]+(\.removing)?$`)
	goBuildDir        = regexp.MustCompile(`^go-build[0-9]+(\.removing)?$`)
)

// heldPorts are the service ports of this program's verifications, from allocation until the services are
// stopped: an instance that is still waiting to start has no process to find yet.
var heldPorts = portHolds{ports: map[int]int{}}

type portHolds struct {
	mu    sync.Mutex
	ports map[int]int
}

func (h *portHolds) hold(port int) {
	h.mu.Lock()
	h.ports[port]++
	h.mu.Unlock()
}

func (h *portHolds) release(port int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ports[port]--; h.ports[port] <= 0 {
		delete(h.ports, port)
	}
}

// reclaimVerifyCache removes the directories of ended verification instances and old go-build directories.
func (n *cleanupPass) reclaimVerifyCache(ctx context.Context, proc string) {
	if n.CacheHome == "" {
		return
	}
	for _, c := range []struct {
		root string
		name *regexp.Regexp
		age  time.Duration
	}{
		{filepath.Join(n.CacheHome, "cadora-verify"), verifyInstanceDir, 0},
		{filepath.Join(n.CacheHome, "cadora-gotmp"), goBuildDir, goBuildAge},
	} {
		if !realDir(c.root) {
			continue
		}
		entries, err := os.ReadDir(c.root)
		if err != nil {
			n.Log.Printf("scan verify cache: %v", err)
			continue
		}
		for _, e := range entries {
			if ctx.Err() != nil {
				return
			}
			// A link is not a directory here, so nothing outside the root is ever followed.
			if e.IsDir() && c.name.MatchString(e.Name()) {
				n.reclaimDir(proc, c.root, e.Name(), c.age)
			}
		}
	}
}

func (n *cleanupPass) reclaimDir(proc, root, name string, age time.Duration) {
	path := filepath.Join(root, name)
	measured := "未知"
	skip := func(reason string) {
		n.Log.Printf("cleanup skip verify-cache path=%q size_bytes=%s reason=%s", path, measured, reason)
	}
	size, err := treeBytes(path)
	if err != nil {
		skip("unknown: " + err.Error())
		return
	}
	measured = strconv.FormatInt(size, 10)
	reason := "instance-ended"
	if age > 0 {
		reason = "old-go-build"
		info, err := os.Lstat(path)
		if err != nil {
			skip("unknown: " + err.Error())
			return
		}
		if time.Since(info.ModTime()) < age {
			skip("recent")
			return
		}
	}
	port, _ := strconv.Atoi(name) // 0 for go-build directories and half-removed ones
	// Also finds a server whose process is not visible from here (another container or user).
	if port > 0 {
		if c, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", name), time.Second); err == nil {
			c.Close()
			skip("port-in-use")
			return
		}
	}
	// Last, so as little time as possible passes between this and the removal.
	user, err := dirUser(proc, root, name)
	if err != nil {
		skip("unknown: " + err.Error())
		return
	}
	if user != "" {
		skip("in-use " + user)
		return
	}
	// Renaming under the lock means an instance that gets this port next never loses files it just wrote.
	heldPorts.mu.Lock()
	if port > 0 && heldPorts.ports[port] > 0 {
		heldPorts.mu.Unlock()
		skip("verification-pending")
		return
	}
	n.Log.Printf("cleanup verify-cache path=%q size_bytes=%d reason=%s (no process, no open files)", path, size, reason)
	gone := path
	if !strings.HasSuffix(name, removing) {
		gone += removing
		err = os.Rename(path, gone)
	}
	heldPorts.mu.Unlock()
	if err == nil {
		err = os.RemoveAll(gone)
	}
	if err != nil {
		n.Log.Printf("clean verify cache %s: %v", path, err)
		return
	}
	n.record("", store.CleanupTotals{Caches: 1, Bytes: size})
}

// dirUser names a process that uses root/name: by an open file, its program or working directory, or by
// naming the directory in its command or environment (a start script that is still building). "" means
// none; an error means it cannot be told.
func dirUser(proc, root, name string) (string, error) {
	entries, err := os.ReadDir(proc)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(real, name)
	mention := filepath.Base(root) + "/" + name // scripts write $HOME/.cache/… unexpanded
	seen := false
	var hidden error
	for _, e := range entries {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		seen = true
		look := func() (bool, error) { return processUses(filepath.Join(proc, e.Name()), root, dir, mention) }
		used, err := look()
		// A process that is just exiting hides its files for a moment before it is gone: look again.
		for try := 0; err != nil && !errors.As(err, new(hiddenError)) && try < 5; try++ {
			time.Sleep(20 * time.Millisecond)
			used, err = look()
		}
		if used {
			return "pid=" + e.Name(), nil
		}
		if err != nil {
			err = fmt.Errorf("pid=%s: %w", e.Name(), err)
			if !errors.As(err, new(hiddenError)) {
				return "", err
			}
			if hidden == nil {
				hidden = err
			}
		}
	}
	if !seen {
		return "", fmt.Errorf("no processes listed in %s", proc)
	}
	// Unreadable is never "not using it": the kernel has to confirm that nothing has the files open.
	if hidden != nil {
		if err := provenClosed(dir); err != nil {
			return "", fmt.Errorf("%w; %w", hidden, err)
		}
	}
	return "", nil
}

// hiddenError is a process outside verification that shows none of its files. Every machine has some for
// good: the system's services, login sessions and key agents. Keeping every directory because of them would
// mean never removing any, so the files themselves are asked instead (provenClosed).
type hiddenError struct{ error }

// loginProcess are the programs that hide their files while running with this user's own credentials.
var loginProcess = map[string]bool{"sshd": true, "sshd-session": true, "(sd-pam)": true, "ssh-agent": true, "gpg-agent": true}

// outsider reports whether a process cannot come from a verification: whatever one starts has this space's
// user and group, and only the system or another user starts something with different ones.
func outsider(comm string, uids, gids []string) bool {
	other := func(ids []string, own int) bool {
		return len(ids) == 4 && slices.ContainsFunc(ids, func(id string) bool { return id != strconv.Itoa(own) })
	}
	return loginProcess[comm] || other(uids, os.Getuid()) || other(gids, os.Getgid())
}

func ended(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ESRCH)
}

// processUses reports whether a process uses dir. Anything that cannot be read is an error, never a "no":
// a hiddenError when it is an outsider that hides all of its files, so that only the files themselves can tell.
func processUses(p, root, dir, mention string) (bool, error) {
	status, err := os.ReadFile(filepath.Join(p, "status"))
	if ended(err) {
		return false, nil
	}
	if err != nil {
		return false, unreadable("status", err)
	}
	var comm, state, uid string
	var uids, gids []string
	for _, line := range strings.Split(string(status), "\n") {
		key, value, _ := strings.Cut(line, ":")
		f := strings.Fields(value)
		if len(f) == 0 {
			continue
		}
		switch key {
		case "Name":
			comm = f[0]
		case "State":
			state = f[0]
		case "Uid":
			uid, uids = f[0], f
		case "Gid":
			gids = f
		}
	}
	if state == "Z" || state == "X" {
		return false, nil // exited: holds no files
	}
	// Without these the rest cannot be interpreted: who it belongs to, or whether it runs at all.
	if comm == "" || len(state) != 1 || !strings.Contains("RSDTtKWPI", state) {
		return false, fmt.Errorf("process status has no valid name or state (name %q, state %q)", comm, state)
	}
	if _, err := strconv.ParseUint(uid, 10, 32); err != nil {
		return false, fmt.Errorf("process status of %q has no valid uid (%q)", comm, uid)
	}
	cmdline, cmdErr := os.ReadFile(filepath.Join(p, "cmdline"))
	if cmdErr != nil && !ended(cmdErr) {
		// The command may be the only thing that names the directory (a start script still building).
		return false, unreadable("cmdline", cmdErr)
	}
	environ, envErr := os.ReadFile(filepath.Join(p, "environ"))
	if mentions(cmdline, mention) || mentions(environ, mention) {
		return true, nil
	}
	// A go command names only GOTMPDIR, not the go-build directory it made there.
	if comm == "go" && strings.HasPrefix(filepath.Base(dir), "go-build") &&
		bytes.Contains(append([]byte{0}, environ...), []byte("\x00GOTMPDIR="+root+"\x00")) {
		return true, nil
	}
	var failed error // the first thing that could not be read
	var hides bool   // every look at its files is refused: cwd, exe and each descriptor
	note := func(what string, err error) {
		if err == nil || ended(err) {
			return
		}
		if failed == nil {
			failed = unreadable(what, err)
		}
	}
	within := func(what string) bool {
		target, err := os.Readlink(filepath.Join(p, what))
		note(what, err)
		hides = hides && errors.Is(err, fs.ErrPermission)
		return err == nil && (target == dir || strings.HasPrefix(target, dir+"/"))
	}
	fds, err := os.ReadDir(filepath.Join(p, "fd"))
	note("fd", err)
	hides = err == nil || errors.Is(err, fs.ErrPermission) // some may be listed and still not be shown
	if within("cwd") || within("exe") {
		return true, nil
	}
	for _, fd := range fds {
		if within("fd/" + fd.Name()) {
			return true, nil
		}
	}
	note("environ", envErr)
	if failed == nil {
		return false, nil
	}
	// Any other process may be using the directory, even without a file open: it may have only the directory
	// itself open or be working in it, and nothing outside the process can tell.
	if hides && outsider(comm, uids, gids) {
		return false, hiddenError{failed}
	}
	return false, failed
}

func unreadable(what string, err error) error {
	var p *fs.PathError
	if errors.As(err, &p) {
		err = p.Err // the path only repeats the pid
	}
	return fmt.Errorf("%s unreadable: %w", what, err)
}

// mentions reports whether text names the directory itself, not one whose name merely starts the same.
func mentions(text []byte, dir string) bool {
	for {
		i := bytes.Index(text, []byte(dir))
		if i < 0 {
			return false
		}
		text = text[i+len(dir):]
		if len(text) == 0 || text[0] < '0' || text[0] > '9' {
			return true
		}
	}
}
