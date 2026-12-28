package store

import "testing"

func TestSlotOverridesMigrationTwice(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec(schemaV81); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(schemaV81); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table' AND name='slot_overrides'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("slot_overrides tables = %d", n)
	}
}
