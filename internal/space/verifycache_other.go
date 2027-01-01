//go:build !linux

package space

import "errors"

func filesIn(string) (map[fileID]bool, error) { return nil, nil }

func provenClosed(string) error { return errors.New("cannot tell whether its files are open") }
