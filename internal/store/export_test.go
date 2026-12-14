package store

// SetStatsFault makes statistics writes fail (nil: back to normal), for tests outside the package.
func SetStatsFault(fn func(what string) error) { statsFault = fn }

// ExecForTest runs a raw statement, for tests that need a state the public API cannot reach.
func ExecForTest(s *Store, q string, args ...any) error { _, err := s.db.Exec(q, args...); return err }

// QueryRowForTest reads one raw row, for tests that check a table the public API does not show as is.
func QueryRowForTest(s *Store, q string, args ...any) interface{ Scan(...any) error } {
	return s.db.QueryRow(q, args...)
}

// MigrationForTest is the SQL that moves the schema to version, for tests outside the package.
func MigrationForTest(version int) string { return migrations[version-1] }
