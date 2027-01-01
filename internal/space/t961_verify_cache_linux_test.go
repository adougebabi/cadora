package space

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// TestT961HiddenProcess is the other process of the test below: it hides its files from its own user, as login
// sessions do, and keeps the descriptor it inherited.
func TestT961HiddenProcess(t *testing.T) {
	if os.Getenv("T961_HIDDEN") == "" {
		t.Skip("helper process")
	}
	name := []byte("holder\x00")
	if err := os.WriteFile("/proc/self/comm", name[:6], 0); err != nil {
		t.Fatal(err)
	}
	if _, _, errno := syscall.RawSyscall(syscall.SYS_PRCTL, syscall.PR_SET_NAME, uintptr(unsafe.Pointer(&name[0])), 0); errno != 0 {
		t.Fatal(errno)
	}
	if _, _, errno := syscall.RawSyscall(syscall.SYS_PRCTL, syscall.PR_SET_DUMPABLE, 0, 0); errno != 0 {
		t.Fatal(errno)
	}
	fmt.Println("ready")
	io.Copy(io.Discard, os.Stdin)
}

// cadora: T-961 C1
// cadora: T-961 C2
func TestVerifyCacheHiddenProcess(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root can read every process")
	}
	for _, holds := range []string{"instance", "go-build", "nothing"} {
		t.Run(holds, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			instance, build := seedInstance(t, n, 1), seedGoBuild(t, n, "go-build1", 2*time.Hour)
			file := map[string]string{"instance": filepath.Join(instance, "data", "control.db"), "go-build": filepath.Join(build, "b001", "x.test"), "nothing": os.DevNull}[holds]
			f, err := os.Open(file)
			if err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command(os.Args[0], "-test.run=^TestT961HiddenProcess$")
			cmd.Env = append(os.Environ(), "T961_HIDDEN=1")
			cmd.ExtraFiles = []*os.File{f}
			cmd.Dir = "/"
			in, _ := cmd.StdinPipe()
			stdout, _ := cmd.StdoutPipe()
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			f.Close()
			stop := func() { in.Close(); cmd.Wait() }
			defer stop()
			if _, err := io.ReadFull(stdout, make([]byte, 6)); err != nil {
				t.Fatal(err)
			}
			p := fmt.Sprintf("/proc/%d", cmd.Process.Pid)
			if _, err := os.ReadDir(p + "/fd"); !os.IsPermission(err) {
				t.Fatalf("the process does not hide its files: %v", err)
			}

			(&cleanupPass{Node: n}).reclaimVerifyCache(t.Context(), "/proc")
			for name, dir := range map[string]string{"instance": instance, "go-build": build} {
				checkCleanupPath(t, dir, name == holds)
				if name == holds {
					checkCleanupPath(t, file, true)
					wantLog(t, out, fmt.Sprintf("cleanup skip verify-cache path=%q size_bytes=%d reason=unknown: pid=", dir, dirSize(dir)))
					wantLog(t, out, " unreadable: permission denied; "+strings.TrimPrefix(file, dir+"/")+" is open in some process")
				} else {
					wantLog(t, out, fmt.Sprintf("cleanup verify-cache path=%q", dir))
				}
			}

			stop()
			(&cleanupPass{Node: n}).reclaimVerifyCache(t.Context(), "/proc")
			checkCleanupPath(t, instance, false)
			checkCleanupPath(t, build, false)
		})
	}
}
