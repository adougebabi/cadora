package store

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
)

var emptyStoreFixture struct {
	sync.Once
	data []byte
	err  error
}

// OpenTestFixture gives each caller a private copy of a freshly migrated empty
// database. Tests that exercise migration use Open directly with their own schema.
func OpenTestFixture(t *testing.T) *Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "store.db")
	emptyStoreFixture.Do(func() {
		emptyStoreFixture.data, emptyStoreFixture.err = createEmptyStoreFixture(path)
	})
	if emptyStoreFixture.err != nil {
		t.Fatal(emptyStoreFixture.err)
	}
	if err := os.WriteFile(path, emptyStoreFixture.data, 0600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func createEmptyStoreFixture(path string) ([]byte, error) {
	s, err := Open(":memory:")
	if err != nil {
		return nil, err
	}
	defer s.Close()
	if err := s.Backup(path); err != nil {
		return nil, err
	}
	return os.ReadFile(path)
}
