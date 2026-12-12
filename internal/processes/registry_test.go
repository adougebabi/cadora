package processes

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func launch(t *testing.T, dir, task, command string) *Process {
	t.Helper()
	cmd := exec.Command("sh", "-c", command)
	cmd.Dir = dir
	p, err := Start(WithTask(context.Background(), dir, task), cmd)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if cmd.ProcessState == nil {
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			_ = cmd.Wait()
		}
	})
	return p
}

func readRows(t *testing.T, dir, task string) []entry {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, "space", "runs", task, "processes.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var rows []entry
	if err = json.Unmarshal(data, &rows); err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestRegistry(t *testing.T) {
	dir := t.TempDir()
	a := launch(t, dir, "T-1", "exec sleep 60")
	b := launch(t, dir, "T-1", "exit 0")
	rows := readRows(t, dir, "T-1")
	if len(rows) != 2 || rows[0].PID != a.cmd.Process.Pid || rows[0].Task != "T-1" || rows[0].Command != "sh -c exec sleep 60" || rows[0].Parent != os.Getpid() {
		t.Fatalf("bad records: %+v", rows)
	}
	if err := b.Wait(); err != nil {
		t.Fatal(err)
	}
	if rows := readRows(t, dir, "T-1"); len(rows) != 1 || rows[0].PID != a.cmd.Process.Pid {
		t.Fatalf("wrong unregister: %+v", rows)
	}
	a.cmd.Process.Kill()
	_ = a.Wait()
	if len(Pending(dir)) != 0 {
		t.Fatal("registry not cleared")
	}
}

func alive(pid int) bool {
	raw, _ := exec.Command("ps", "-p", strconv.Itoa(pid), "-o", "stat=").Output()
	stat := strings.TrimSpace(string(raw))
	return stat != "" && !strings.HasPrefix(stat, "Z")
}

func childPID(t *testing.T, dir string) int {
	t.Helper()
	for range 200 {
		raw, _ := os.ReadFile(filepath.Join(dir, "child"))
		pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
		if err == nil && pid > 1 && alive(pid) {
			t.Cleanup(func() {
				if alive(pid) {
					_ = syscall.Kill(pid, syscall.SIGKILL)
				}
			})
			return pid
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("missing child")
	return 0
}

func TestReaper(t *testing.T) {
	for _, state := range []string{"done", "failed", "canceled"} {
		t.Run(state, func(t *testing.T) {
			dir := t.TempDir()
			script := "sleep 60 & echo $! >child; wait"
			if state == "failed" {
				script = "trap '' TERM; " + script
			}
			p := launch(t, dir, "T-1", script)
			child := childPID(t, dir)
			other := launch(t, dir, "T-2", "exec sleep 60")
			stranger := launch(t, dir, "", "exec sleep 60")
			snapshot := Pending(dir)
			for _, active := range []string{"running", "awaiting_acceptance", "awaiting_merge", "parked", ""} {
				snapshot.Reap(map[string]string{"T-1": active})
				if !alive(child) || !alive(p.record.PID) {
					t.Fatalf("premature cleanup: %q", active)
				}
			}
			retry := launch(t, dir, "T-1", "exec sleep 60")
			for range 2 {
				snapshot.Reap(map[string]string{"T-1": state})
			}
			if alive(p.record.PID) || alive(child) {
				t.Fatal("tree remains")
			}
			_ = p.Wait()
			if !alive(other.record.PID) || !alive(stranger.record.PID) || !alive(retry.record.PID) {
				t.Fatal("unrelated process killed")
			}
			if rows := readRows(t, dir, "T-1"); len(rows) != 1 || rows[0].PID != retry.record.PID {
				t.Fatalf("unexpected registry: %+v", rows)
			}
			audit, err := os.ReadFile(filepath.Join(dir, "space", "runs", "T-1", "cleanup.log"))
			if err != nil {
				t.Fatal(err)
			}
			for _, pid := range []int{p.record.PID, child} {
				if strings.Count(string(audit), fmt.Sprintf("task=T-1 pid=%d reason=%s signal=TERM", pid, state)) != 1 {
					t.Fatalf("TERM audit: %s", audit)
				}
			}
			if state == "failed" && !strings.Contains(string(audit), "signal=KILL") {
				t.Fatalf("missing escalation: %s", audit)
			}
		})
	}
}

func TestOrphan(t *testing.T) {
	commands := []string{"sleep 60"}
	if runtime.GOOS == "linux" {
		commands = append(commands, "env -i sleep 60")
		if _, err := exec.LookPath("setsid"); err == nil {
			commands = append(commands, "setsid sleep 60")
		}
	}
	for _, cmd := range commands {
		t.Run(cmd, func(t *testing.T) {
			dir := t.TempDir()
			p := launch(t, dir, "T-1", cmd+" & echo $! >child")
			child := childPID(t, dir)
			if err := p.Wait(); err != nil {
				t.Fatal(err)
			}
			if rows := readRows(t, dir, "T-1"); len(rows) != 1 || rows[0].PID != child {
				t.Fatalf("lost child: %+v", rows)
			}
			Pending(dir).Reap(map[string]string{"T-1": "done"})
			if alive(child) || len(Pending(dir)) != 0 {
				t.Fatal("orphan remains")
			}
		})
	}
}

func TestStalePID(t *testing.T) {
	dir := t.TempDir()
	other := launch(t, dir, "", "exec sleep 60")
	o := owner{filepath.Join(dir, "space", "runs"), "T-1"}
	err := o.update(func([]entry) []entry {
		return []entry{{Task: o.task, PID: other.record.PID, Leader: other.record.PID, Birth: "old", Token: "expired"}}
	})
	if err != nil {
		t.Fatal(err)
	}
	Pending(dir).Reap(map[string]string{o.task: "done"})
	if !alive(other.record.PID) || len(Pending(dir)) != 0 {
		t.Fatal("stale PID was used or kept")
	}
}
