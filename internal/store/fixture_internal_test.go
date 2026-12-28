package store

import (
	"context"
	"database/sql"
	"sync"
	"testing"
)

var emptyStoreFixture = sync.OnceValues(func() ([]byte, error) {
	s, err := Open(":memory:")
	if err != nil {
		return nil, err
	}
	defer s.Close()
	var data []byte
	err = withFixtureConnection(s.db, func(raw any) error {
		var err error
		data, err = raw.(interface{ Serialize() ([]byte, error) }).Serialize()
		return err
	})
	return data, err
})

// OpenTestFixture restores a fresh empty schema into a private in-memory database
// with the same options as Open. Tests of migration can still open their own schema.
func OpenTestFixture(t *testing.T) *Store {
	t.Helper()
	data, err := emptyStoreFixture()
	if err != nil {
		t.Fatal(err)
	}
	db, err := openSQLiteDB(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	if err := withFixtureConnection(db, func(raw any) error {
		return raw.(interface{ Deserialize([]byte) error }).Deserialize(data)
	}); err != nil {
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

func withFixtureConnection(db *sql.DB, fn func(any) error) error {
	conn, err := db.Conn(context.Background())
	if err != nil {
		return err
	}
	defer conn.Close()
	return conn.Raw(fn)
}
