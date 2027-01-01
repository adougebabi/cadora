package space

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// filesIn lists everything in dir, and dir itself, by device and inode.
func filesIn(dir string) (map[fileID]bool, error) {
	files := map[fileID]bool{}
	err := filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		files[idOf(info)] = true
		return nil
	})
	return files, err
}

func idOf(info fs.FileInfo) fileID {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return fileID{}
	}
	dev := uint64(st.Dev)
	return fileID{uint64(unix.Major(dev)), uint64(unix.Minor(dev)), uint64(st.Ino)}
}

// created is when dir was made, which renaming or writing to it does not change; zero when the file system does
// not keep it.
func created(dir string) time.Time {
	var st unix.Statx_t
	if unix.Statx(unix.AT_FDCWD, dir, unix.AT_SYMLINK_NOFOLLOW, unix.STATX_BTIME, &st) != nil || st.Mask&unix.STATX_BTIME == 0 {
		return time.Time{}
	}
	return time.Unix(st.Btime.Sec, int64(st.Btime.Nsec))
}

// provenClosed returns nil only when the kernel confirms, for every single file under dir, that no process at all
// has it open, mapped or running. A write lease is granted only then, whoever the other process is and whether or
// not its /proc entries can be read. The lease ends at once, when the file is closed here.
//
// It goes through the whole directory whatever it meets: an entry that cannot be asked about (a pipe, a socket,
// a device) must not hide an open file behind it, and is itself no confirmation.
func provenClosed(dir string) error {
	var open, unsure error
	count := 0
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err == nil && (d.IsDir() || d.Type()&fs.ModeSymlink != 0) {
			return nil
		}
		if err == nil {
			err = fileClosed(path, d)
		}
		if err == nil {
			return nil
		}
		rel, _ := filepath.Rel(dir, path)
		if errors.Is(err, errFileOpen) {
			open = fmt.Errorf("%s %w", rel, err)
			return fs.SkipAll // nothing found later can change this
		}
		if count++; unsure == nil {
			unsure = fmt.Errorf("cannot tell whether %s is open: %w", rel, err)
		}
		return nil
	})
	if open != nil {
		return open
	}
	if count > 1 {
		return fmt.Errorf("%w (and %d more)", unsure, count-1)
	}
	return unsure
}

func fileClosed(path string, d fs.DirEntry) error {
	if !d.Type().IsRegular() {
		return errors.New("not a regular file")
	}
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer syscall.Close(fd)
	// Something may have it open just for a moment, as a program being started here does.
	for try := 0; ; try++ {
		_, err = unix.FcntlInt(uintptr(fd), unix.F_SETLEASE, unix.F_WRLCK)
		if err != unix.EAGAIN {
			return err
		}
		if try == 3 {
			return errFileOpen
		}
		time.Sleep(10 * time.Millisecond)
	}
}
