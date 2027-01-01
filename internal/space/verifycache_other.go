//go:build !linux

package space

import "errors"

func provenClosed(string) error { return errors.New("cannot tell whether its files are open") }
