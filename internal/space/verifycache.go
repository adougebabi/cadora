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
	skip := func(reason string) {
		n.Log.Printf("cleanup skip verify-cache path=%q reason=%s", path, reason)
	}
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
	size, err := treeBytes(path)
	if err != nil {
		skip("unknown: " + err.Error())
		return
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
	for _, e := range entries {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		seen = true
		used, err := processUses(filepath.Join(proc, e.Name()), root, dir, mention)
		// A process that is just exiting hides its files for a moment before it is gone: look again.
		for try := 0; err != nil && try < 5; try++ {
			time.Sleep(20 * time.Millisecond)
			used, err = processUses(filepath.Join(proc, e.Name()), root, dir, mention)
		}
		if err != nil {
			return "", fmt.Errorf("pid=%s: %w", e.Name(), err)
		}
		if used {
			return "pid=" + e.Name(), nil
		}
	}
	if !seen {
		return "", fmt.Errorf("no processes listed in %s", proc)
	}
	return "", nil
}

func ended(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ESRCH)
}

func processUses(p, root, dir, mention string) (bool, error) {
	status, err := os.ReadFile(filepath.Join(p, "status"))
	if ended(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var comm, state, uid string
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
			uid = f[0]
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
		return false, fmt.Errorf("cmdline unreadable: %w", cmdErr)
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
	denied := envErr != nil && !ended(envErr)
	within := func(link string) bool {
		target, err := os.Readlink(link)
		if err != nil {
			denied = denied || !ended(err)
			return false
		}
		return target == dir || strings.HasPrefix(target, dir+"/")
	}
	if within(filepath.Join(p, "cwd")) || within(filepath.Join(p, "exe")) {
		return true, nil
	}
	fds, err := os.ReadDir(filepath.Join(p, "fd"))
	denied = denied || (err != nil && !ended(err))
	for _, fd := range fds {
		if within(filepath.Join(p, "fd", fd.Name())) {
			return true, nil
		}
	}
	// Login sessions and key agents of this user always hide their files, and their command shows they are
	// not an instance. One that could be an instance, or does not say what it is, leaves the answer open.
	if denied && uid == strconv.Itoa(os.Getuid()) &&
		(len(cmdline) == 0 || comm == "cadora" || comm == "go" || strings.HasSuffix(comm, ".test")) {
		return false, fmt.Errorf("cannot read the open files of %q", comm)
	}
	return false, nil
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
