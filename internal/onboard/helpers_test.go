package onboard

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// binDir is a directory for stand-in executables, put first on PATH. The test temp dir is used unless it
// sits on a noexec mount, in which case the directory goes under the package instead.
func binDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	probe := filepath.Join(dir, "probe")
	os.WriteFile(probe, []byte("#!/bin/sh\nexit 0\n"), 0o755)
	if exec.Command(probe).Run() != nil {
		var err error
		if dir, err = os.MkdirTemp(".", ".bin-"); err != nil {
			t.Fatal(err)
		}
		if dir, err = filepath.Abs(dir); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.RemoveAll(dir) })
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return dir
}

func writeScript(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
}
