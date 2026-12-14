package store

import (
	"slices"
	"strconv"
	"testing"
)

func TestPlatformBackfill(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	cases := map[string]string{`["pc","mobile"]`: `["优化","PC","手机"]`, `["other"]`: `["优化"]`, `["internal/api"]`: `["优化"]`, `bad`: `["优化"]`}
	for area := range cases {
		exec(`INSERT INTO tasks(id,project_id,kind,title,state,updated,areas,labels) VALUES(?,'demo','dev','test','ready',0,?,'["优化"]')`, area, area)
	}
	for range 2 {
		exec("PRAGMA user_version = " + strconv.Itoa(slices.Index(migrations, schemaV51)))
		if err := s.migrate(); err != nil {
			t.Fatal(err)
		}
		for area, want := range cases {
			var got string
			if err := s.db.QueryRow("SELECT labels FROM tasks WHERE id=?", area).Scan(&got); err != nil || got != want {
				t.Fatalf("%s: got %s want %s err %v", area, got, want, err)
			}
		}
	}
}
