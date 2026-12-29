package space

import (
	"bytes"
	"context"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"cadora/internal/processes"
)

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

// A process a run leaves in the background (a preview server started by a check script) is stopped when
// the task's last run on the space ends, not only once the task is finished.
func TestRunLeftoversStopWhenTheRunEnds(t *testing.T) {
	n := &Node{Dir: t.TempDir()}
	ctx := processes.WithTask(context.Background(), n.Dir, "T-1")
	start := func() int {
		t.Helper()
		cmd := exec.Command("sh", "-c", "sleep 60 >/dev/null 2>&1 & echo $!")
		var out bytes.Buffer
		cmd.Stdout = &out
		p, err := processes.Start(ctx, cmd)
		if err != nil {
			t.Fatal(err)
		}
		if err := p.Wait(); err != nil {
			t.Fatal(err)
		}
		pid, err := strconv.Atoi(strings.TrimSpace(out.String()))
		if err != nil {
			t.Fatalf("pid %q: %v", out.String(), err)
		}
		t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) })
		return pid
	}
	first := n.runStarted("T-1")
	second := n.runStarted("T-1") // another run of the same task is still going
	pid := start()
	first()
	if !alive(pid) {
		t.Fatal("stopped while another run of the task was still going")
	}
	second()
	deadline := time.Now().Add(5 * time.Second)
	for alive(pid) {
		// The shell's child is reparented; a zombie still answers kill 0 until it is reaped.
		if out, _ := exec.Command("ps", "-o", "stat=", "-p", strconv.Itoa(pid)).Output(); strings.HasPrefix(strings.TrimSpace(string(out)), "Z") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the leftover process is still running after the run ended")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if left := processes.Pending(n.Dir)["T-1"]; len(left) != 0 {
		t.Fatalf("still registered: %d", len(left))
	}
}
