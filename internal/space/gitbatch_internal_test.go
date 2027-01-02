package space

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A process git leaves behind (an ssh ControlPersist master) holds the output open: the check still ends.
func TestGitBatchDoesNotWaitForLeftovers(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "git"), []byte("#!/bin/sh\nsleep 20 &\necho ok\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	start := time.Now()
	out, err := gitBatch(context.Background(), "", "ls-remote")
	if err != nil || out != "ok\n" {
		t.Fatalf("out = %q, err = %v", out, err)
	}
	if d := time.Since(start); d > 10*time.Second {
		t.Fatalf("waited %v for a leftover process", d)
	}
}
