//go:build unix

package space

import (
	"os"
	"os/exec"
	"syscall"
)

// diskFree is the space left for this user under dir, in bytes; -1 when it cannot tell.
func diskFree(dir string) int64 {
	var st syscall.Statfs_t
	if syscall.Statfs(dir, &st) != nil {
		return -1
	}
	return int64(st.Bavail) * int64(st.Bsize)
}

// tmpExec writes a tiny script into dir and runs it.
func tmpExec(dir string) error {
	f, err := os.CreateTemp(dir, "cadora-exec-*.sh")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	f.WriteString("#!/bin/sh\nexit 0\n")
	f.Close()
	if err := os.Chmod(name, 0o755); err != nil {
		return err
	}
	return exec.Command(name).Run()
}
