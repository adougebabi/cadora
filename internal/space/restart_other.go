//go:build !unix

package space

import "errors"

// Restart is not supported here: the service manager starts the new program after the space exits.
func Restart() error { return errors.New("restart the space to run the new version") }
