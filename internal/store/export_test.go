package store

// SetStatsFault makes statistics writes fail (nil: back to normal), for tests outside the package.
func SetStatsFault(fn func(what string) error) { statsFault = fn }
