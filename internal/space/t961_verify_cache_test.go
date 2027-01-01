package space

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

// deletionLog checks that a directory still exists when its removal is logged.
type deletionLog struct {
	bytes.Buffer
	t *testing.T
}

func (l *deletionLog) Write(b []byte) (int, error) {
	if _, rest, ok := strings.Cut(string(b), "cleanup verify-cache path="); ok {
		quoted, err := strconv.QuotedPrefix(rest)
		if err != nil {
			l.t.Error(err)
		}
		path, _ := strconv.Unquote(quoted)
		if _, err := os.Stat(path); err != nil {
			l.t.Errorf("logged after removal: %s", path)
		}
	}
	return l.Buffer.Write(b)
}

func verifyCacheNode(t *testing.T) (*Node, *deletionLog) {
	out := &deletionLog{t: t}
	return &Node{Dir: t.TempDir(), CacheHome: t.TempDir(), Log: log.New(out, "", 0)}, out
}

func seedInstance(t *testing.T, n *Node, port int) string {
	dir := filepath.Join(n.CacheHome, "cadora-verify", strconv.Itoa(port))
	cleanupFile(t, filepath.Join(dir, "cadora"), 100)
	cleanupFile(t, filepath.Join(dir, "data", "control.db"), 23)
	return dir
}

func seedGoBuild(t *testing.T, n *Node, name string, age time.Duration) string {
	dir := filepath.Join(n.CacheHome, "cadora-gotmp", name)
	cleanupFile(t, filepath.Join(dir, "b001", "x.test"), 50)
	at := time.Now().Add(-age)
	if err := os.Chtimes(dir, at, at); err != nil {
		t.Fatal(err)
	}
	return dir
}

func wantLog(t *testing.T, out *deletionLog, line string) {
	t.Helper()
	if !strings.Contains(out.String(), line) {
		t.Errorf("no %q in log:\n%s", line, out.String())
	}
}

// procView is a /proc with only the given processes, each the real one.
func procView(t *testing.T, pids ...int) string {
	t.Helper()
	dir := t.TempDir()
	for _, pid := range append(pids, os.Getpid()) {
		if err := os.Symlink(fmt.Sprintf("/proc/%d", pid), filepath.Join(dir, strconv.Itoa(pid))); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// wantKept checks that the directory is still there and that its skip was logged, whichever reason came first:
// any process of the machine whose files cannot be read makes it "unknown".
func wantKept(t *testing.T, out *deletionLog, dir string) {
	t.Helper()
	checkCleanupPath(t, dir, true)
	line := regexp.MustCompile(`cleanup skip verify-cache path=` + regexp.QuoteMeta(strconv.Quote(dir)) + ` size_bytes=[0-9]+ reason=(in-use|unknown|port-in-use|verification-pending|recent)`)
	if !line.MatchString(out.String()) {
		t.Errorf("no skip of %s in log:\n%s", dir, out.String())
	}
}

func needProc(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("needs /proc")
	}
}

// cadora: T-961 C1
func TestVerifyCacheReclaimsEndedInstances(t *testing.T) {
	needProc(t)
	n, out := verifyCacheNode(t)
	port := freePort()
	ended := seedInstance(t, n, port)
	// The instance ran here and has exited.
	run := exec.Command("sh", "-c", "exec 3<data/control.db; exit 0")
	run.Dir = ended
	if err := run.Run(); err != nil {
		t.Fatal(err)
	}
	interrupted := filepath.Join(n.CacheHome, "cadora-verify", "4.removing")
	cleanupFile(t, filepath.Join(interrupted, "cadora"), 7)
	old := seedGoBuild(t, n, "go-build123", 2*time.Hour)
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(n.CacheHome, "cadora-verify", "5")); err != nil {
		t.Fatal(err)
	}
	var kept []string
	for _, p := range []string{"cadora-verify/sites/a/index.html", "cadora-verify/sites-real/a/index.html", "cadora-verify/pnpm-store/v3/x", "cadora-gotmp/other/x", "go-build/00/x"} {
		p = filepath.Join(n.CacheHome, p)
		cleanupFile(t, p, 1)
		kept = append(kept, p)
	}

	n.proc = procView(t, run.Process.Pid)
	n.housekeepWithReport(t.Context(), nil, "manual")
	if strings.Contains(out.String(), "cleanup skip") {
		t.Errorf("kept something:\n%s", out.String())
	}
	for _, p := range []string{ended, ended + removing, interrupted, old} {
		checkCleanupPath(t, p, false)
	}
	for _, p := range append(kept, outside) {
		checkCleanupPath(t, p, true)
	}
	wantLog(t, out, fmt.Sprintf("cleanup verify-cache path=%q size_bytes=123 reason=instance-ended", ended))
	wantLog(t, out, fmt.Sprintf("cleanup verify-cache path=%q size_bytes=50 reason=old-go-build", old))
	if freed := n.cleanupResult.FreedBytes; freed == nil || *freed != 180 {
		t.Errorf("freed = %v, want 180", freed)
	}
}

// cadora: T-961 C2
func TestVerifyCacheKeepsUsedInstances(t *testing.T) {
	needProc(t)
	n, out := verifyCacheNode(t)
	// Each process says it is ready, then waits for its input to close.
	start := func(dir, script string, args ...string) {
		t.Helper()
		cmd := exec.Command("sh", append([]string{"-c", script + "; echo ready; read x"}, args...)...)
		cmd.Dir = dir
		in, _ := cmd.StdinPipe()
		stdout, _ := cmd.StdoutPipe()
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { in.Close(); cmd.Wait() })
		if _, err := io.ReadFull(stdout, make([]byte, 6)); err != nil {
			t.Fatal(err)
		}
	}
	var kept []string
	opened := seedInstance(t, n, 1)
	t.Setenv("T961_FILE", "control.db")
	start(filepath.Join(opened, "data"), `exec 3<"$T961_FILE"; cd /`)
	kept = append(kept, opened)
	cwd := seedInstance(t, n, 2)
	start(cwd, ":")
	kept = append(kept, cwd)
	building := seedInstance(t, n, 3)
	start("/", `: "$HOME/.cache/cadora-verify/3"`)
	kept = append(kept, building)

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	kept = append(kept, seedInstance(t, n, l.Addr().(*net.TCPAddr).Port), seedGoBuild(t, n, "go-build1", 0))

	n.housekeepWithReport(t.Context(), nil, "one")
	for _, dir := range kept {
		wantKept(t, out, dir)
	}
	if strings.Contains(out.String(), "cleanup verify-cache path=") {
		t.Errorf("removal logged:\n%s", out.String())
	}
}

// cadora: T-961 C2
func TestVerifyCacheKeepsPendingVerification(t *testing.T) {
	needProc(t)
	n, out := verifyCacheNode(t)
	n.proc = procView(t)

	// Verification has the port, but its service has not started.
	env, broken := startEnv(context.Background(), t.TempDir(), &Recipe{Services: []Service{{Name: "api", skip: true}}}, &reporter{})
	if broken != nil {
		t.Fatal(broken.Summary)
	}
	defer env.stop()
	pending := seedInstance(t, n, env.ports["api"])
	n.housekeepWithReport(t.Context(), nil, "one")
	wantKept(t, out, pending)
	wantLog(t, out, "reason=verification-pending")

	env.stop()
	n.housekeepWithReport(t.Context(), nil, "two")
	checkCleanupPath(t, pending, false)
}

// cadora: T-961 C2
func TestVerifyCacheKeepsUnknownState(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root can read every process")
	}
	for _, c := range []struct {
		name, comm, state, cmdline, environ string
		status                              string // replaces the whole status file
		denied                              bool
		badLink                             string // an entry whose target cannot be read
		noCmdline                           bool   // cmdline exists but cannot be read
		instance, build                     string // skip reason, "" when removed
	}{
		{name: "no process list", instance: "unknown", build: "unknown"},
		{name: "unreadable instance", comm: "cadora", state: "S", cmdline: "./cadora\x00server", denied: true, instance: "unknown", build: "unknown"},
		{name: "unreadable and nameless", comm: "x", state: "S", denied: true, instance: "unknown", build: "unknown"},
		{name: "no state", status: "Name:\tnode\nUid:\t1\t1\t1\t1\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "empty state", status: "Name:\tnode\nState:\t\nUid:\t1\t1\t1\t1\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "invalid state", comm: "node", state: "?", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "no name", status: "State:\tS (sleeping)\nUid:\t1\t1\t1\t1\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "no uid", status: "Name:\tnode\nState:\tS (sleeping)\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "empty status", status: "\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "unreadable cmdline", comm: "node", state: "S", environ: "A=1\x00", noCmdline: true, instance: "unknown: pid=42: cmdline unreadable", build: "unknown: pid=42: cmdline unreadable"},
		{name: "unrelated process", comm: "node", state: "S", cmdline: "node"},
		{name: "unreadable fd list", comm: "node", state: "S", cmdline: "node", denied: true, instance: "unknown: pid=42: fd unreadable: permission denied", build: "unknown: pid=42: fd unreadable: permission denied"},
		{name: "unreadable descriptor", comm: "node", state: "S", cmdline: "node", badLink: "fd/3", instance: "unknown: pid=42: fd/3 unreadable", build: "unknown: pid=42: fd/3 unreadable"},
		{name: "unreadable cwd", comm: "node", state: "S", cmdline: "node", badLink: "cwd", instance: "unknown: pid=42: cwd unreadable", build: "unknown: pid=42: cwd unreadable"},
		{name: "unreadable exe", comm: "node", state: "S", cmdline: "node", badLink: "exe", instance: "unknown: pid=42: exe unreadable", build: "unknown: pid=42: exe unreadable"},
		{name: "zombie", comm: "cadora", state: "Z", denied: true},
		{name: "go command", comm: "go", state: "S", cmdline: "go\x00test", environ: "A=1\x00GOTMPDIR=%s\x00", build: "in-use"},
		{name: "longer port", comm: "cadora", state: "S", cmdline: "/h/.cache/cadora-verify/10/cadora"},
	} {
		t.Run(c.name, func(t *testing.T) {
			n, out := verifyCacheNode(t)
			instance, build := seedInstance(t, n, 1), seedGoBuild(t, n, "go-build1", 2*time.Hour)
			proc := t.TempDir()
			if c.comm != "" {
				p := filepath.Join(proc, "42")
				fd := filepath.Join(p, "fd")
				if err := os.MkdirAll(fd, 0o700); err != nil {
					t.Fatal(err)
				}
				environ := strings.ReplaceAll(c.environ, "%s", filepath.Join(n.CacheHome, "cadora-gotmp"))
				status := c.status
				if status == "" {
					status = fmt.Sprintf("Name:\t%s\nState:\t%s (x)\nUid:\t%d\t0\t0\t0\n", c.comm, c.state, os.Getuid())
				}
				for name, text := range map[string]string{
					"status": status, "cmdline": c.cmdline, "environ": environ,
				} {
					if err := os.WriteFile(filepath.Join(p, name), []byte(text), 0o600); err != nil {
						t.Fatal(err)
					}
				}
				// Other descriptors are readable and point elsewhere.
				if err := os.Symlink("/dev/null", filepath.Join(fd, "0")); err != nil {
					t.Fatal(err)
				}
				if c.badLink != "" {
					if err := os.WriteFile(filepath.Join(p, c.badLink), nil, 0o600); err != nil {
						t.Fatal(err)
					}
				}
				if c.noCmdline {
					if err := os.Chmod(filepath.Join(p, "cmdline"), 0); err != nil {
						t.Fatal(err)
					}
				}
				if c.denied {
					os.Chmod(fd, 0)
					t.Cleanup(func() { os.Chmod(fd, 0o700) })
				}
			}
			(&cleanupPass{Node: n}).reclaimVerifyCache(t.Context(), proc)
			for dir, reason := range map[string]string{instance: c.instance, build: c.build} {
				checkCleanupPath(t, dir, reason != "")
				if dir == instance {
					checkCleanupPath(t, filepath.Join(dir, "data", "control.db"), reason != "")
				}
				if reason != "" {
					wantLog(t, out, fmt.Sprintf("cleanup skip verify-cache path=%q size_bytes=%d reason=%s", dir, dirSize(dir), reason))
				}
			}
		})
	}
}
