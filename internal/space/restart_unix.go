//go:build unix

package space

import (
	"os"
	"path/filepath"
	"syscall"
)

// Restart replaces this process with the program now on disk, same arguments and environment (after
// ErrRestart). A service manager sees the same process keep running.
func Restart() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return err
	}
	return syscall.Exec(exe, os.Args, os.Environ())
}
