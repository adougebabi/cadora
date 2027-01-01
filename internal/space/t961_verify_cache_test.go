// Owner: T-961. When a verification cache may be removed and when it must stay; see also
// t961_verify_cache_linux_test.go.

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

// unusedName is an instance number that no other process of the machine mentions in its command, for the tests
// that look at all of them.
func unusedName() int { return int(time.Now().UnixNano()) }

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

// wantKept checks that the directory is still there and that its skip gives the reason of this scenario. Who is
// named matters: another process of the machine must not make the test pass.
func wantKept(t *testing.T, out *deletionLog, dir, reason string) {
	t.Helper()
	checkCleanupPath(t, dir, true)
	line := regexp.MustCompile(`(?m)^cleanup skip verify-cache path=` + regexp.QuoteMeta(strconv.Quote(dir)) + ` size_bytes=[0-9]+ reason=` + reason)
	if !line.MatchString(out.String()) {
		t.Errorf("no skip of %s with reason %q in log:\n%s", dir, reason, out.String())
	}
}

// inUse and unreadableBy are the reasons of a skip because of one process.
func mmapped(pid int) string { return fmt.Sprintf(`in-use: mmap pid=%d$`, pid) }
func inUse(pid int) string   { return fmt.Sprintf(`in-use pid=%d$`, pid) }
func unreadableBy(pid int) string {
	return fmt.Sprintf(`unknown: (pid=[0-9]+: .*; )?pid=%d: (cwd|exe|fd|fd/[0-9]+) unreadable: permission denied`, pid)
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
	start := func(dir, script string) (pid int) {
		t.Helper()
		cmd := exec.Command("sh", "-c", script+"; echo ready; read x")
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
		return cmd.Process.Pid
	}
	want := map[string]string{}
	opened := seedInstance(t, n, unusedName())
	t.Setenv("T961_FILE", "control.db")
	want[opened] = inUse(start(filepath.Join(opened, "data"), `exec 3<"$T961_FILE"; cd /`))
	cwd := seedInstance(t, n, unusedName())
	want[cwd] = inUse(start(cwd, ":"))
	script := unusedName()
	building := seedInstance(t, n, script)
	want[building] = inUse(start("/", fmt.Sprintf(`: "$HOME/.cache/cadora-verify/%d"`, script)))

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	want[seedInstance(t, n, l.Addr().(*net.TCPAddr).Port)] = "port-in-use$"
	want[seedGoBuild(t, n, "go-build1", 0)] = "recent$"
	running := seedGoBuild(t, n, fmt.Sprintf("go-build%d", unusedName()), 2*time.Hour)
	want[running] = inUse(start(filepath.Join(running, "b001"), "exec 3<x.test; cd /"))

	n.housekeepWithReport(t.Context(), nil, "one")
	for dir, reason := range want {
		wantKept(t, out, dir, reason)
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
	wantKept(t, out, pending, "verification-pending$")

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
		maps                                string // the file; "-": missing, "!": cannot be read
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
		{name: "no gid", status: "Name:\tnode\nState:\tS (sleeping)\nUid:\t1\t1\t1\t1\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "empty status", status: "\n", comm: "node", cmdline: "node", instance: "unknown", build: "unknown"},
		{name: "unreadable cmdline", comm: "node", state: "S", environ: "A=1\x00", noCmdline: true, instance: "unknown: pid=42: cmdline unreadable", build: "unknown: pid=42: cmdline unreadable"},
		{name: "unrelated process", comm: "node", state: "S", cmdline: "node"},
		{name: "unreadable fd list", comm: "node", state: "S", cmdline: "node", denied: true, instance: "unknown: pid=42: fd unreadable: permission denied", build: "unknown: pid=42: fd unreadable: permission denied"},
		{name: "unreadable descriptor", comm: "node", state: "S", cmdline: "node", badLink: "fd/3", instance: "unknown: pid=42: fd/3 unreadable", build: "unknown: pid=42: fd/3 unreadable"},
		{name: "unreadable cwd", comm: "node", state: "S", cmdline: "node", badLink: "cwd", instance: "unknown: pid=42: cwd unreadable", build: "unknown: pid=42: cwd unreadable"},
		{name: "unreadable maps", comm: "node", state: "S", cmdline: "node", maps: "!", instance: "unknown: pid=42: maps unreadable: permission denied", build: "unknown: pid=42: maps unreadable: permission denied"},
		{name: "missing maps", comm: "node", state: "S", cmdline: "node", maps: "-", instance: "unknown: pid=42: maps unreadable", build: "unknown: pid=42: maps unreadable"},
		{name: "other files mapped", comm: "node", state: "S", cmdline: "node", maps: "7f00-7f01 r--p 00000000 00:1f 7 /usr/lib/x.so\n7f02-7f03 rw-p 00000000 00:00 0 [heap]\n"},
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
					status = fmt.Sprintf("Name:\t%[1]s\nState:\t%[2]s (x)\nUid:\t%[3]d\t%[3]d\t%[3]d\t%[3]d\nGid:\t%[4]d\t%[4]d\t%[4]d\t%[4]d\n", c.comm, c.state, os.Getuid(), os.Getgid())
				}
				for name, text := range map[string]string{
					"status": status, "cmdline": c.cmdline, "environ": environ, "maps": c.maps,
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
				switch c.maps {
				case "-":
					os.Remove(filepath.Join(p, "maps"))
				case "!":
					os.Chmod(filepath.Join(p, "maps"), 0)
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

// cadora: T-961 C2
func TestVerifyCacheOutsider(t *testing.T) {
	uid, gid := os.Getuid(), os.Getgid()
	if uid == 0 {
		t.Skip("root's own processes are not outsiders to root")
	}
	// Each process: name, parent, session, user, group, cgroup, age relative to the directory.
	type process struct {
		comm                      string
		parent, session, uid, gid int
		cgroup                    string
		older                     bool
	}
	const service, login = "/system.slice/ssh.service", "/user.slice/user-1.slice/session-1.scope"
	// The system process that a connection belongs to is itself under sshd, pid 5.
	sshd := process{"sshd-session", 5, 10, 0, 0, login, false}
	manager := process{"systemd", 1, 10, uid, gid, login, true}
	shell := process{"bash", 1, 10, uid, gid, login, true}
	sudo := process{"sudo", 30, 10, 0, 0, login, false} // pid 30 is a shell of this user
	for _, c := range []struct {
		name   string
		parent process // pid 10
		p      process // pid 20
		want   bool
	}{
		{"login session", sshd, process{"sshd-session", 10, 10, uid, gid, login, false}, true},
		{"only the name of one", shell, process{"sshd-session", 10, 10, uid, gid, login, true}, false},
		{"only the names, parent too", process{"sshd-session", 1, 10, uid, gid, login, true}, process{"sshd-session", 10, 10, uid, gid, login, false}, false},
		{"only the names, parent with sudo", process{"sshd-session", 30, 10, 0, 0, login, false}, process{"sshd-session", 10, 10, uid, gid, login, false}, false},
		{"only the name, orphaned", sshd, process{"sshd-session", 1, 20, uid, gid, login, false}, false},
		{"command of a login session", sshd, process{"holder", 10, 20, uid, gid, login, true}, false},
		{"service manager's helper", manager, process{"(sd-pam)", 10, 10, uid, gid, login, false}, true},
		{"only its name, adopted by the manager", manager, process{"(sd-pam)", 10, 20, uid, gid, login, false}, false},
		{"key agent's name", manager, process{"ssh-agent", 10, 20, uid, gid, login, true}, false},

		{"system service of another user", manager, process{"node", 1, 20, uid + 1, gid, service, false}, true},
		{"system service with its own group", manager, process{"node", 1, 20, uid, gid + 1, service, false}, true},
		{"child of root's half of a connection", sshd, process{"sftp", 10, 20, 0, 0, login, false}, true},
		{"from outside the container", manager, process{"init", 0, 20, 0, 0, "/", false}, true},
		{"another user, started here", shell, process{"node", 10, 20, uid + 1, gid, login, false}, false},
		{"another group, started here", shell, process{"node", 10, 20, uid, gid + 1, login, false}, false},
		{"another user, through sudo", sudo, process{"node", 10, 20, uid + 1, gid + 1, login, false}, false},
		{"another user, origin lost", shell, process{"node", 1, 20, uid + 1, gid, login, false}, false},
		{"another user, no cgroups", shell, process{"node", 1, 20, uid + 1, gid, "/", false}, false},
		{"another user, older than the directory", shell, process{"node", 1, 20, uid + 1, gid, login, true}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			proc := t.TempDir()
			const boot = 1_700_000_000
			born := time.Unix(boot+1000, 0)
			if err := os.WriteFile(filepath.Join(proc, "stat"), []byte(fmt.Sprintf("cpu 1\nbtime %d\nprocesses 1\n", boot)), 0o600); err != nil {
				t.Fatal(err)
			}
			for pid, p := range map[int]process{5: {"sshd", 1, 5, 0, 0, service, true}, 10: c.parent, 20: c.p, 30: shell} {
				started := 1005 * 100 // ticks since boot
				if p.older {
					started = 500 * 100
				}
				cleanupFile(t, filepath.Join(proc, strconv.Itoa(pid), "status"), 0)
				for name, text := range map[string]string{
					"status": fmt.Sprintf("Name:\t%s\nState:\tS (sleeping)\nPPid:\t%d\nUid:\t%[3]d\t%[3]d\t%[3]d\t%[3]d\nGid:\t%[4]d\t%[4]d\t%[4]d\t%[4]d\n", p.comm, p.parent, p.uid, p.gid),
					"stat":   fmt.Sprintf("%d (%s) S %d %d %d 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 %d 0", pid, p.comm, p.parent, p.session, p.session, started),
					"cgroup": "0::" + p.cgroup + "\n",
				} {
					if err := os.WriteFile(filepath.Join(proc, strconv.Itoa(pid), name), []byte(text), 0o600); err != nil {
						t.Fatal(err)
					}
				}
			}
			p := filepath.Join(proc, "20")
			status, err := readStatus(p)
			if err != nil {
				t.Fatal(err)
			}
			if got := outsider(p, status, target{born: born}); got != c.want {
				t.Errorf("outsider = %v, want %v", got, c.want)
			}
		})
	}
}
