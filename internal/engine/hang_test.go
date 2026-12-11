package engine

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// An agent often leaves a dev server running in the background. Once the engine itself exits the run is
// over: it must not wait for the leftover process, which still holds the output pipes.
func TestRunEndsWhenTheEngineExitsDespiteBackgroundChildren(t *testing.T) {
	dir := t.TempDir()
	work := filepath.Join(dir, "work")
	os.Mkdir(work, 0o755)
	pidFile := filepath.Join(dir, "bg.pid")
	c := Custom{Def: CustomDef{Key: "bg", Command: "sleep 60 & echo $! > " + pidFile + "; echo 做完了", Binary: "sh"}}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	start := time.Now()
	res, err := c.Run(ctx, Invocation{Dir: work, Prompt: "x"}, make(chan Event, 64))
	if err != nil || !res.OK || res.Summary != "做完了" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if d := time.Since(start); d > 10*time.Second {
		t.Fatalf("waited %v for a background child", d)
	}
	// The leftover process is stopped with the run.
	raw, _ := os.ReadFile(pidFile)
	pid := strings.TrimSpace(string(raw))
	time.Sleep(200 * time.Millisecond)
	if out, _ := exec.Command("ps", "-o", "stat=", "-p", pid).Output(); len(strings.TrimSpace(string(out))) > 0 && !strings.HasPrefix(strings.TrimSpace(string(out)), "Z") {
		t.Fatalf("background child %s still running (%s)", pid, out)
	}
}
