// Owner: T-961. These tests pin down when a verification cache may be removed: what cannot be read of a process
// is never "not using it". Each case is a wrong removal that acceptance found by hand, most recently (R-4058) a
// process that only took the name sshd-session and had nothing but an instance's data directory open.
// web/e2e/regression/t961-verify-cache-reclaim.mjs repeats them with the real program.

package space

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// TestT961HiddenProcess is the other process of the tests below: it hides its files from its own user, as login
// sessions do, and keeps the descriptor it inherited.
func TestT961HiddenProcess(t *testing.T) {
	name := os.Getenv("T961_HIDDEN")
	if name == "" {
		t.Skip("helper process")
	}
	// Both are seen from outside through /proc/<pid>, which shows the first thread.
	if err := os.WriteFile(fmt.Sprintf("/proc/self/task/%d/comm", os.Getpid()), []byte(name), 0); err != nil {
		t.Fatal(err)
	}
	if _, _, errno := syscall.RawSyscall(syscall.SYS_PRCTL, syscall.PR_SET_DUMPABLE, 0, 0); errno != 0 {
		t.Fatal(errno)
	}
	fmt.Println("ready")
	io.Copy(io.Discard, os.Stdin)
}

// startHidden runs the helper under a process name, holding path open. stop ends it.
func startHidden(t *testing.T, name, path string) (pid int, stop func()) {
	t.Helper()
	f, err := os.Open(path) // O_RDONLY, on a directory too
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cmd := exec.Command(os.Args[0], "-test.run=^TestT961HiddenProcess$")
	cmd.Env = append(os.Environ(), "T961_HIDDEN="+name)
	cmd.ExtraFiles = []*os.File{f}
	cmd.Dir = "/"
	in, _ := cmd.StdinPipe()
	stdout, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	stop = func() { in.Close(); cmd.Wait() }
	t.Cleanup(stop)
	if _, err := io.ReadFull(stdout, make([]byte, 6)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Readlink(fmt.Sprintf("/proc/%d/fd/3", cmd.Process.Pid)); !os.IsPermission(err) {
		t.Fatalf("the process does not hide its files: %v", err)
	}
	return cmd.Process.Pid, stop
}

// TestT961MappedFile is another helper: it maps T961_MAPPED and closes it, unmaps it at the first line of input
// and ends with the input.
func TestT961MappedFile(t *testing.T) {
	path := os.Getenv("T961_MAPPED")
	if path == "" {
		t.Skip("helper process")
	}
	os.Unsetenv("T961_MAPPED")
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	data, err := syscall.Mmap(int(f.Fd()), 0, 1, syscall.PROT_READ, syscall.MAP_SHARED)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	fmt.Println("ready")
	in := bufio.NewReader(os.Stdin)
	in.ReadString('\n')
	syscall.Munmap(data)
	fmt.Println("unmap")
	io.Copy(io.Discard, in)
}

// A file stays in use while it is mapped, after its descriptor is closed.
//
// cadora: T-961 C1
// cadora: T-961 C2
func TestVerifyCacheMappedFile(t *testing.T) {
	for _, c := range []struct {
		name, file string
		change     func(t *testing.T, file, outside string) string // what to map, and what happens to the file first
		after      func(t *testing.T, file string)                 // and once it is mapped
	}{
		{name: "instance data", file: "cadora-verify/1/data/control.db"},
		{name: "go-build file", file: "cadora-gotmp/go-build1/b001/x.test"},
		// Only the inode tells: the mapping shows a path elsewhere.
		{name: "under another name", file: "cadora-verify/1/data/control.db", change: func(t *testing.T, file, outside string) string {
			if err := os.Link(file, outside); err != nil {
				t.Skip(err)
			}
			return outside
		}},
		// Only the path tells: the file is no longer in the directory.
		{name: "removed file", file: "cadora-verify/1/data/control.db", after: func(t *testing.T, file string) {
			if err := os.Remove(file); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			dirs := map[string]string{"1": seedInstance(t, n, 1), "go-build1": seedGoBuild(t, n, "go-build1", 2*time.Hour)}
			file := filepath.Join(n.CacheHome, c.file)
			used := dirs[strings.Split(c.file, "/")[1]]
			info, err := os.Stat(file)
			if err != nil {
				t.Fatal(err)
			}
			inode := fmt.Sprintf(" %d ", info.Sys().(*syscall.Stat_t).Ino)
			target := file
			if c.change != nil {
				target = c.change(t, file, filepath.Join(n.CacheHome, "linked"))
			}
			// Naming the directory in the environment would count as using it, so the helper gets a link.
			link := filepath.Join(t.TempDir(), "file")
			if err := os.Symlink(target, link); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command(os.Args[0], "-test.run=^TestT961MappedFile$")
			cmd.Env = append(os.Environ(), "T961_MAPPED="+link)
			cmd.Dir = "/"
			in, _ := cmd.StdinPipe()
			stdout, _ := cmd.StdoutPipe()
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer func() { in.Close(); cmd.Wait() }()
			line := make([]byte, 6)
			if _, err := io.ReadFull(stdout, line); err != nil {
				t.Fatal(err)
			}
			if c.after != nil {
				c.after(t, file)
			}
			pid := cmd.Process.Pid
			maps := func() string {
				raw, err := os.ReadFile(fmt.Sprintf("/proc/%d/maps", pid))
				if err != nil {
					t.Fatal(err)
				}
				return string(raw)
			}
			if !strings.Contains(maps(), inode) {
				t.Fatal("the file is not mapped")
			}
			n.proc = procView(t, pid)

			n.housekeepWithReport(t.Context(), nil, "mapped")
			for _, dir := range dirs {
				if dir == used {
					wantKept(t, out, dir, mmapped(pid))
				} else {
					checkCleanupPath(t, dir, false)
				}
			}
			if c.after == nil {
				checkCleanupPath(t, file, true)
			}

			// It lives on without the mapping: now nothing uses the directory.
			io.WriteString(in, "\n")
			if _, err := io.ReadFull(stdout, line); err != nil {
				t.Fatal(err)
			}
			n.housekeepWithReport(t.Context(), nil, "unmapped")
			checkCleanupPath(t, used, false)
			if strings.Contains(maps(), inode) {
				t.Error("a removed file is still mapped")
			}
		})
	}
}

// holdOpen starts a process whose input is path and returns its pid; stop ends it.
func holdOpen(t *testing.T, path string, command ...string) (pid int, stop func()) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cmd := exec.Command(command[0], command[1:]...)
	cmd.Stdin, cmd.Dir = f, "/"
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	stop = func() { syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); cmd.Wait() }
	t.Cleanup(stop)
	if _, err := fmt.Fscan(out, &pid); err != nil {
		stop()
		t.Skipf("cannot start %v: %v", command, err)
	}
	return pid, stop
}

// A pipe is met before the file that is in use: it must not end the check, and is no confirmation itself
// (acceptance found the instance removed after two passes that had kept it without the pipe).
//
// cadora: T-961 C2
func TestVerifyCachePipeBeforeOpenFile(t *testing.T) {
	for _, c := range []struct {
		name, dir, file string
		seen            bool // whether the process is in view, or only the kernel knows of it
	}{
		{"instance", "cadora-verify/1", "data/control.db", true},
		{"instance, process unseen", "cadora-verify/1", "data/control.db", false},
		{"go-build", "cadora-gotmp/go-build1", "b001/x.test", true},
		{"go-build, process unseen", "cadora-gotmp/go-build1", "b001/x.test", false},
	} {
		t.Run(c.name, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			seedInstance(t, n, 1)
			seedGoBuild(t, n, "go-build1", 0)
			dir := filepath.Join(n.CacheHome, c.dir)
			file, pipe, link := filepath.Join(dir, c.file), filepath.Join(dir, "0-pipe"), filepath.Join(n.CacheHome, "linked")
			if err := os.Link(file, link); err != nil {
				t.Skip(err)
			}
			pid, stop := holdOpen(t, link, "sh", "-c", "echo $$; exec sleep 300")
			reason := `unknown: ` + regexp.QuoteMeta(c.file) + ` is open in some process$`
			n.proc = procView(t)
			if c.seen {
				n.proc, reason = procView(t, pid), inUse(pid)
			}
			old := time.Now().Add(-2 * time.Hour)
			pass := func(reason string) {
				t.Helper()
				os.Chtimes(dir, old, old)
				out.Reset()
				(&cleanupPass{Node: n}).reclaimVerifyCache(t.Context(), n.proc)
				if reason == "" {
					checkCleanupPath(t, dir, false)
					return
				}
				wantKept(t, out, dir, reason)
				checkCleanupPath(t, file, true)
				if strings.Contains(out.String(), fmt.Sprintf("cleanup verify-cache path=%q", dir)) {
					t.Errorf("removal logged:\n%s", out.String())
				}
			}
			pass(reason)
			if err := syscall.Mkfifo(pipe, 0o600); err != nil {
				t.Fatal(err)
			}
			pass(reason)
			pass(reason)
			stop()
			// Nobody can say whether the pipe is in use.
			pass(`unknown: cannot tell whether 0-pipe is open: not a regular file$`)
			if err := os.Remove(pipe); err != nil {
				t.Fatal(err)
			}
			pass("")
		})
	}
}

// A process with another group, which hides its files from this user, has only a directory open. No file lease
// can tell, so it must count as unknown.
//
// cadora: T-961 C2
func TestVerifyCacheOtherGroupHoldsDirectory(t *testing.T) {
	group := ""
	ids, _ := os.Getgroups()
	for _, id := range ids {
		if g, err := user.LookupGroupId(strconv.Itoa(id)); err == nil && id != os.Getgid() {
			group = g.Name
		}
	}
	if _, err := exec.LookPath("sg"); err != nil || group == "" || os.Getuid() == 0 {
		t.Skip("needs sg and a second group; TestVerifyCacheOutsider covers the rule without them")
	}
	for _, holds := range []string{"cadora-verify/1/data", "cadora-gotmp/go-build1/b001"} {
		t.Run(holds, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			instance, build := seedInstance(t, n, 1), seedGoBuild(t, n, "go-build1", 2*time.Hour)
			pid, stop := holdOpen(t, filepath.Join(n.CacheHome, holds), "sg", group, "-c", "echo $$; exec sleep 300")
			if _, err := os.Readlink(fmt.Sprintf("/proc/%d/fd/0", pid)); !os.IsPermission(err) {
				t.Skipf("the process does not hide its files: %v", err)
			}
			n.proc = procView(t, pid)
			for _, round := range []string{"one", "two"} {
				out.Reset()
				n.housekeepWithReport(t.Context(), nil, round)
				wantKept(t, out, instance, unreadableBy(pid))
				wantKept(t, out, build, unreadableBy(pid))
				checkCleanupPath(t, filepath.Join(instance, "data", "control.db"), true)
				checkCleanupPath(t, filepath.Join(build, "b001", "x.test"), true)
			}
			stop()
			n.housekeepWithReport(t.Context(), nil, "ended")
			checkCleanupPath(t, instance, false)
			checkCleanupPath(t, build, false)
		})
	}
}

// The kernel's answer also counts when no process in view uses the file.
//
// cadora: T-961 C2
func TestVerifyCacheFileInUseUnseen(t *testing.T) {
	n, out := verifyCacheNode(t)
	instance := seedInstance(t, n, 1)
	f, err := os.Open(filepath.Join(instance, "data", "control.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	other := exec.Command("sleep", "60")
	if err := other.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { other.Process.Kill(); other.Wait() }()
	n.proc = procView(t, other.Process.Pid)
	if err := os.Remove(filepath.Join(n.proc, strconv.Itoa(os.Getpid()))); err != nil {
		t.Fatal(err)
	}
	n.housekeepWithReport(t.Context(), nil, "one")
	wantKept(t, out, instance, `unknown: data/control.db is open in some process$`)
}

// cadora: T-961 C1
// cadora: T-961 C2
func TestVerifyCacheHiddenProcess(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root can read every process")
	}
	for _, comm := range []string{"holder", "sshd-session"} { // a name proves nothing
		for name, holds := range map[string]string{
			"data directory":     "cadora-verify/1/data",
			"data file":          "cadora-verify/1/data/control.db",
			"go-build directory": "cadora-gotmp/go-build1/b001",
			"go-build file":      "cadora-gotmp/go-build1/b001/x.test",
			"something else":     "", // nothing shows that it is unrelated
		} {
			t.Run(comm+" "+name, func(t *testing.T) {
				n, out := verifyCacheNode(t)
				instance, build := seedInstance(t, n, 1), seedGoBuild(t, n, "go-build1", 2*time.Hour)
				pid, stop := startHidden(t, comm, filepath.Join(n.CacheHome, holds))
				n.proc = procView(t, pid)

				n.housekeepWithReport(t.Context(), nil, "alive")
				wantKept(t, out, instance, unreadableBy(pid))
				wantKept(t, out, build, unreadableBy(pid))
				checkCleanupPath(t, filepath.Join(instance, "data", "control.db"), true)
				checkCleanupPath(t, filepath.Join(build, "b001", "x.test"), true)

				stop()
				n.housekeepWithReport(t.Context(), nil, "ended")
				checkCleanupPath(t, instance, false)
				checkCleanupPath(t, build, false)
			})
		}
	}
}

// A system process that always hides its files does not stop the cleanup, unless the kernel says that a file
// is open somewhere.
//
// cadora: T-961 C1
// cadora: T-961 C2
func TestVerifyCacheOutsiderAsksKernel(t *testing.T) {
	if _, err := os.Readlink("/proc/1/cwd"); !os.IsPermission(err) {
		t.Skip("process 1 does not hide its files here")
	}
	if s, err := readStatus("/proc/1"); err != nil || !outsider("/proc/1", s, target{}) {
		t.Skip("process 1 belongs to this user")
	}
	n, out := verifyCacheNode(t)
	n.proc = procView(t, 1)
	free, open := seedInstance(t, n, 1), seedInstance(t, n, 2)
	// This process is not in view: only the kernel knows about the open file.
	if err := os.Remove(filepath.Join(n.proc, strconv.Itoa(os.Getpid()))); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(filepath.Join(open, "data", "control.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	n.housekeepWithReport(t.Context(), nil, "one")
	checkCleanupPath(t, free, false)
	wantKept(t, out, open, `unknown: pid=1: .*; data/control.db is open in some process$`)
}

// The same with every process of this machine in view.
//
// cadora: T-961 C2
func TestVerifyCacheHiddenDataDirectory(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root can read every process")
	}
	n, out := verifyCacheNode(t)
	instance := seedInstance(t, n, unusedName())
	pid, _ := startHidden(t, "sshd-session", filepath.Join(instance, "data"))
	n.housekeepWithReport(t.Context(), nil, "alive")
	wantKept(t, out, instance, unreadableBy(pid))
	checkCleanupPath(t, filepath.Join(instance, "data", "control.db"), true)
}
