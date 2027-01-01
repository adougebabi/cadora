package space

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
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
	for _, c := range []struct {
		name, comm, holds string // holds: relative to the cache home
		instance, build   bool   // kept while the process lives
	}{
		{"data directory", "holder", "cadora-verify/1/data", true, true},
		{"data file", "holder", "cadora-verify/1/data/control.db", true, true},
		{"go-build directory", "holder", "cadora-gotmp/go-build1/b001", true, true},
		{"go-build file", "holder", "cadora-gotmp/go-build1/b001/x.test", true, true},
		// Nothing shows that this one is unrelated.
		{"something else", "holder", "", true, true},
		// A login session is unrelated, unless the kernel says that a file is open.
		{"login session", "sshd-session", "", false, false},
		{"login session with a file", "sshd-session", "cadora-verify/1/data/control.db", true, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			instance, build := seedInstance(t, n, 1), seedGoBuild(t, n, "go-build1", 2*time.Hour)
			pid, stop := startHidden(t, c.comm, filepath.Join(n.CacheHome, c.holds))
			n.proc = procView(t, pid)

			n.housekeepWithReport(t.Context(), nil, "alive")
			for dir, kept := range map[string]bool{instance: c.instance, build: c.build} {
				if kept {
					wantKept(t, out, dir)
					wantLog(t, out, fmt.Sprintf("path=%q size_bytes=%d reason=unknown: pid=%d: ", dir, dirSize(dir), pid))
				} else {
					checkCleanupPath(t, dir, false)
					wantLog(t, out, fmt.Sprintf("cleanup verify-cache path=%q", dir))
				}
			}
			if c.instance {
				checkCleanupPath(t, filepath.Join(instance, "data", "control.db"), true)
			}

			stop()
			n.housekeepWithReport(t.Context(), nil, "ended")
			checkCleanupPath(t, instance, false)
			checkCleanupPath(t, build, false)
		})
	}
}

// The same with every process of this machine in view.
//
// cadora: T-961 C2
func TestVerifyCacheHiddenDataDirectory(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root can read every process")
	}
	n, out := verifyCacheNode(t)
	instance := seedInstance(t, n, 1)
	startHidden(t, "holder", filepath.Join(instance, "data"))
	n.housekeepWithReport(t.Context(), nil, "alive")
	wantKept(t, out, instance)
	checkCleanupPath(t, filepath.Join(instance, "data", "control.db"), true)
}
