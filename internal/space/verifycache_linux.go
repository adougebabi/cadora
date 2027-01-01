package space

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"syscall"
)

const setLease = 1024 // F_SETLEASE, missing from syscall

// provenClosed returns nil only when the kernel confirms that no process at all has a file under dir open,
// mapped or running. A write lease is granted only then, whoever the other process is and whether or not its
// /proc entries can be read. The lease ends at once, when the file is closed here.
func provenClosed(dir string) error {
	return filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		if !d.Type().IsRegular() {
			return fmt.Errorf("cannot tell whether %s is open", rel) // a socket, pipe or device
		}
		fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
		if err != nil {
			return fmt.Errorf("cannot tell whether %s is open: %w", rel, err)
		}
		defer syscall.Close(fd)
		_, _, errno := syscall.Syscall(syscall.SYS_FCNTL, uintptr(fd), setLease, syscall.F_WRLCK)
		if errno == syscall.EAGAIN {
			return fmt.Errorf("%s is open in some process", rel)
		}
		if errno != 0 {
			return fmt.Errorf("cannot tell whether %s is open: %w", rel, errno)
		}
		return nil
	})
}
