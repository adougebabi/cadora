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
	pending := func() bool { return port > 0 && heldPorts.ports[port] > 0 } // with heldPorts.mu
	heldPorts.mu.Lock()
	waiting := pending()
	heldPorts.mu.Unlock()
	if waiting {
		skip("verification-pending")
		return
	}
	// Last, so as little time as possible passes between this and the removal.
	user, err := dirUser(proc, root, name)
	if err != nil {
		skip("unknown: " + err.Error())
		return
	}
	if user != "" {
		skip("in-use" + user)
		return
	}
	// Renaming under the lock means an instance that gets this port next never loses files it just wrote.
	heldPorts.mu.Lock()
	if pending() { // since the first look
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

// dirUser names a process that uses root/name: by an open or mapped file, its program or working directory, or by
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
	files, err := filesIn(dir)
	if err != nil {
		return "", err
	}
	t := target{root: root, dir: dir, mention: mention, files: files, inodes: map[uint64]bool{}, born: created(dir)}
	for id := range files {
		t.inodes[id.inode] = true
	}
	seen := false
	var unknown []string
	var hidden error
	for _, e := range entries {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		seen = true
		look := func() (string, error) { return processUses(filepath.Join(proc, e.Name()), t) }
		used, err := look()
		// A process that is just exiting hides its files for a moment before it is gone: look again.
		for try := 0; err != nil && !errors.As(err, new(hiddenError)) && len(unknown) == 0 && try < 5; try++ {
			time.Sleep(20 * time.Millisecond)
			used, err = look()
		}
		if used != "" {
			return used, nil
		}
		if err == nil {
			continue
		}
		err = fmt.Errorf("pid=%s: %w", e.Name(), err)
		if !errors.As(err, new(hiddenError)) {
			unknown = append(unknown, err.Error()) // keep looking: a later process may be a certain user
		} else if hidden == nil {
			hidden = err
		}
	}
	if !seen {
		return "", fmt.Errorf("no processes listed in %s", proc)
	}
	if len(unknown) > 0 {
		return "", errors.New(strings.Join(unknown, "; "))
	}
	// Unreadable is never "not using it": the kernel has to confirm that nothing has the files open.
	// Without hidden processes it is asked too: a file can be in use in ways that no process lists, such as a
	// descriptor on its way through a socket. No answer about even one file is no confirmation.
	err = provenClosed(dir)
	if hidden != nil && err != nil {
		return "", fmt.Errorf("%w; %w", hidden, err)
	}
	return "", err
}

// target is a directory that processes are checked against.
type target struct {
	root, dir string
	mention   string          // how commands name it
	files     map[fileID]bool // everything in it, directories and itself included
	inodes    map[uint64]bool // the inodes of files
	born      time.Time       // when it was created; zero when that is not known
}

// opened reports whether a descriptor of the process at p is a file of the directory opened under another name.
func (t target) opened(p, fd string) (bool, error) {
	info, err := os.ReadFile(filepath.Join(p, "fdinfo", fd))
	if err != nil {
		return false, err
	}
	_, ino, _ := strings.Cut(string(info), "\nino:")
	ino, _, _ = strings.Cut(ino, "\n")
	inode, err := strconv.ParseUint(strings.TrimSpace(ino), 10, 64)
	if err != nil || !t.inodes[inode] {
		return false, nil // older kernels do not tell the inode; provenClosed still does its part
	}
	// Asked only now: this can hang for a descriptor on a dead network mount.
	st, err := os.Stat(filepath.Join(p, "fd", fd))
	if err != nil {
		return false, err
	}
	return t.files[idOf(st)], nil
}

// errFileOpen is the kernel's word that a file is open, mapped or running somewhere.
var errFileOpen = errors.New("is open in some process")

// hiddenError is a process outside verification that shows none of its files. Every machine has some for
// good: the system's services and login sessions. Keeping every directory because of them would mean never
// removing any, so the files themselves are asked instead (provenClosed).
type hiddenError struct{ error }

// processStatus is what /proc/<pid>/status says of a process, readable for every process.
type processStatus struct {
	comm, state, parent string
	uids, gids          []string // real, effective, saved, file system
}

func readStatus(p string) (s processStatus, err error) {
	raw, err := os.ReadFile(filepath.Join(p, "status"))
	for _, line := range strings.Split(string(raw), "\n") {
		key, value, _ := strings.Cut(line, ":")
		f := strings.Fields(value)
		if len(f) == 0 {
			continue
		}
		switch key {
		case "Name":
			s.comm = f[0]
		case "State":
			s.state = f[0]
		case "PPid":
			s.parent = f[0]
		case "Uid":
			s.uids = f
		case "Gid":
			s.gids = f
		}
	}
	return s, err
}

// outsider reports whether the system shows that a process (at p, in /proc) has nothing to do with the
// directory t. Its name says nothing, any process can take one (T-961: a test process called sshd-session had an
// instance's data open), and nor do another user or group alone: sudo and sg start such processes from a
// verification too.
func outsider(p string, s processStatus, t target) bool {
	if !allIDs(s.uids, os.Getuid()) || !allIDs(s.gids, os.Getgid()) {
		// One that is older than the directory was not started by anything that used it.
		return fromSystem(p, s, 0) || startedBefore(p, t.born)
	}
	up := filepath.Join(filepath.Dir(p), s.parent)
	parent, err := readStatus(up)
	// A process whose parent ended is given to process 1, so that one being the system's proves nothing.
	if s.parent == "" || s.parent == "0" || s.parent == "1" || err != nil {
		return false
	}
	switch s.comm {
	case "sshd", "sshd-session": // the user's half of a connection, under root's half
		return strings.HasPrefix(parent.comm, "sshd") && allIDs(parent.uids, 0) && fromSystem(up, parent, 0)
	case "(sd-pam)": // made by the user's service manager, in the manager's own session; adopted ones have another
		sid := statField(p, 6)
		return parent.comm == "systemd" && sid == s.parent && sid == statField(up, 6)
	}
	return false
}

func allIDs(ids []string, id int) bool {
	return len(ids) == 4 && !slices.ContainsFunc(ids, func(v string) bool { return v != strconv.Itoa(id) })
}

// fromSystem reports whether a process of another user was started by the system itself: it is process 1 or from
// outside (the kernel, a container's host), it is in a system service other than this space's, or its parent is
// such a process. What a user's session or this space starts keeps its place under them, whoever it runs as.
func fromSystem(p string, s processStatus, depth int) bool {
	if filepath.Base(p) == "1" || s.parent == "0" {
		return true
	}
	if group := systemService(filepath.Join(p, "cgroup")); group != "" && group != systemService("/proc/self/cgroup") {
		return true
	}
	if s.parent == "" || s.parent == "1" || depth > 50 {
		return false
	}
	up := filepath.Join(filepath.Dir(p), s.parent)
	parent, err := readStatus(up)
	if err != nil || len(parent.uids) != 4 || allIDs(parent.uids, os.Getuid()) && allIDs(parent.gids, os.Getgid()) {
		return false
	}
	return fromSystem(up, parent, depth+1)
}

// systemService is the cgroup of a system service in a /proc/<pid>/cgroup file, "" for any other.
func systemService(file string) string {
	raw, _ := os.ReadFile(file)
	for line := range strings.Lines(string(raw)) {
		f := strings.SplitN(strings.TrimSpace(line), ":", 3) // hierarchy:controllers:path
		if len(f) == 3 && (f[1] == "" || f[1] == "name=systemd") && strings.HasPrefix(f[2], "/system.slice/") {
			return f[2]
		}
	}
	return ""
}

// startedBefore reports whether a process started clearly before t. Both times come from the kernel.
func startedBefore(p string, t time.Time) bool {
	raw, _ := os.ReadFile(filepath.Join(filepath.Dir(p), "stat"))
	_, boot, ok := strings.Cut(string(raw), "\nbtime ")
	boot, _, _ = strings.Cut(boot, "\n")
	sec, err := strconv.ParseInt(boot, 10, 64)
	ticks, err2 := strconv.ParseInt(statField(p, 22), 10, 64)
	if !ok || err != nil || err2 != nil || t.IsZero() {
		return false
	}
	// The boot time is in whole seconds and follows clock corrections.
	return time.Unix(sec, 0).Add(time.Duration(ticks) * (time.Second / 100)).Before(t.Add(-10 * time.Second))
}

// statField is a field of /proc/<pid>/stat after the name, numbered as in proc(5); "" when it cannot be read.
func statField(p string, n int) string {
	raw, _ := os.ReadFile(filepath.Join(p, "stat"))
	f := strings.Fields(string(raw[bytes.LastIndexByte(raw, ')')+1:])) // the name before it can hold spaces
	if len(f) < n-2 {
		return ""
	}
	return f[n-3]
}

func ended(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ESRCH)
}

// processUses says how a process uses a directory, as the end of an "in-use" reason; "" when it does not.
// Anything that cannot be read is an error, never a "no": a hiddenError when it is an outsider that hides all of
// its files, so that only the files themselves can tell.
func processUses(p string, t target) (string, error) {
	pid := " pid=" + filepath.Base(p)
	status, err := readStatus(p)
	if ended(err) {
		return "", nil
	}
	if err != nil {
		return "", unreadable("status", err)
	}
	comm, state := status.comm, status.state
	if state == "Z" || state == "X" {
		return "", nil // exited: holds no files
	}
	// Without these the rest cannot be interpreted: who it belongs to, or whether it runs at all.
	if comm == "" || len(state) != 1 || !strings.Contains("RSDTtKWPI", state) {
		return "", fmt.Errorf("process status has no valid name or state (name %q, state %q)", comm, state)
	}
	for _, ids := range [][]string{status.uids, status.gids} {
		if len(ids) != 4 || slices.ContainsFunc(ids, func(id string) bool { _, err := strconv.ParseUint(id, 10, 32); return err != nil }) {
			return "", fmt.Errorf("process status of %q has no valid uid or gid (%q)", comm, ids)
		}
	}
	cmdline, cmdErr := os.ReadFile(filepath.Join(p, "cmdline"))
	if cmdErr != nil && !ended(cmdErr) {
		// The command may be the only thing that names the directory (a start script still building).
		return "", unreadable("cmdline", cmdErr)
	}
	environ, envErr := os.ReadFile(filepath.Join(p, "environ"))
	if mentions(cmdline, t.mention) || mentions(environ, t.mention) {
		return pid, nil
	}
	// A go command names only GOTMPDIR, not the go-build directory it made there.
	if comm == "go" && strings.HasPrefix(filepath.Base(t.dir), "go-build") &&
		bytes.Contains(append([]byte{0}, environ...), []byte("\x00GOTMPDIR="+t.root+"\x00")) {
		return pid, nil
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
		return err == nil && (target == t.dir || strings.HasPrefix(target, t.dir+"/"))
	}
	fds, err := os.ReadDir(filepath.Join(p, "fd"))
	note("fd", err)
	hides = err == nil || errors.Is(err, fs.ErrPermission) // some may be listed and still not be shown
	if within("cwd") || within("exe") {
		return pid, nil
	}
	for _, fd := range fds {
		if within("fd/" + fd.Name()) {
			return pid, nil
		}
		same, err := t.opened(p, fd.Name())
		if same {
			return pid, nil
		}
		note("fd/"+fd.Name(), err)
	}
	// A mapped file stays in use after its descriptor is closed.
	maps, err := os.ReadFile(filepath.Join(p, "maps"))
	if mapped(maps, t.dir, t.files) {
		return ": mmap" + pid, nil
	}
	note("maps", err)
	if ended(err) && !hides && failed == nil {
		failed = unreadable("maps", err) // it is exiting, or only seems to be: the caller looks again
	}
	note("environ", envErr)
	if failed == nil {
		return "", nil
	}
	// Any other process may be using the directory, even without a file open: it may have only the directory
	// itself open or be working in it, and nothing outside the process can tell.
	if hides && outsider(p, status, t) {
		return "", hiddenError{failed}
	}
	return "", failed
}

// fileID is a file as /proc/<pid>/maps identifies it: device and inode, which hold when the file is mapped
// under another name.
type fileID struct{ major, minor, inode uint64 }

// mapped reports whether maps (/proc/<pid>/maps) has a file under dir: one of files, or one removed since,
// which only its old path still tells.
func mapped(maps []byte, dir string, files map[fileID]bool) bool {
	for line := range strings.Lines(string(maps)) {
		// address perms offset major:minor inode path
		f := strings.Fields(line)
		if len(f) < 5 || f[4] == "0" {
			continue // not a file
		}
		major, minor, _ := strings.Cut(f[3], ":")
		var id fileID
		var errs [3]error
		id.major, errs[0] = strconv.ParseUint(major, 16, 64)
		id.minor, errs[1] = strconv.ParseUint(minor, 16, 64)
		id.inode, errs[2] = strconv.ParseUint(f[4], 10, 64)
		if errors.Join(errs[:]...) == nil && files[id] {
			return true
		}
		if strings.Contains(line, " "+dir+"/") {
			return true
		}
	}
	return false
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
