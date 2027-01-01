//go:build !linux

package space

import (
	"errors"
	"io/fs"
	"time"
)

// Without /proc nothing gets this far: every directory is kept.

func filesIn(string) (map[fileID]bool, error) { return nil, errors.New("not supported on this system") }
func idOf(fs.FileInfo) fileID                 { return fileID{} }
func created(string) time.Time                { return time.Time{} }
func provenClosed(string) error               { return errors.New("not supported on this system") }
