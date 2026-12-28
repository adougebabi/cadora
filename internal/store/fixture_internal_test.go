package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"modernc.org/sqlite"
)

var emptyStoreFixture struct {
	sync.Once
	data []byte
	err  error
}

// OpenTestFixture restores a fresh empty schema into a private in-memory database
// with the same options as Open. Tests of migration can still open their own schema.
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
	db, err := openSQLiteDB(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreTestFixture(db, path); err != nil {
		db.Close()
		t.Fatal(err)
	}
	s, err := initStore(db, ":memory:")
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

func restoreTestFixture(db *sql.DB, path string) error {
	conn, err := db.Conn(context.Background())
	if err != nil {
		return err
	}
	defer conn.Close()
	return conn.Raw(func(raw any) error {
		backup, err := raw.(interface {
			NewRestore(string) (*sqlite.Backup, error)
		}).NewRestore(path)
		if err != nil {
			return err
		}
		for {
			more, err := backup.Step(-1)
			if err != nil || !more {
				return errors.Join(err, backup.Finish())
			}
		}
	})
}
