// Owner: T-961. These tests pin down when a verification cache may be removed: what cannot be read of a process
// is never "not using it". Each case is a wrong removal that acceptance found by hand, most recently (R-4058) a
// process that only took the name sshd-session and had nothing but an instance's data directory open.
// web/e2e/regression/t961-verify-cache-reclaim.mjs repeats them with the real program.

package space

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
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
	if s, err := readStatus("/proc/1"); err != nil || !outsider("/proc/1", s) {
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
