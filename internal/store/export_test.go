package store

// SetStatsFault makes statistics writes fail (nil: back to normal), for tests outside the package.
func SetStatsFault(fn func(what string) error) { statsFault = fn }

// ExecForTest runs a raw statement, for tests that need a state the public API cannot reach.
func ExecForTest(s *Store, q string, args ...any) error { _, err := s.db.Exec(q, args...); return err }
