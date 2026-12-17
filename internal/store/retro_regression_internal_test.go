package store

import (
	"testing"

	"cadora/internal/model"
)

// Kept criteria proved by a check on tasks done in the period count as regression tests left behind.
func TestRetroRegressionTests(t *testing.T) {
	f := newRetroFix(t)
	id := f.task("开发", nil, nil, -30)
	crit := []model.Criterion{
		{ID: "C1", Text: "a", Keep: true, Status: "pass", Proof: "check"},
		{ID: "C2", Text: "b", Keep: true, Status: "pass", Proof: "ai"},
		{ID: "C3", Text: "c", Status: "pass", Proof: "check"},
	}
	f.exec("UPDATE tasks SET state='done', criteria=?, updated=? WHERE id=?", encodeJSON(crit), f.at(-2), id)
	d, err := f.s.Retro("demo", f.at(-24*7), f.at(1))
	if err != nil {
		t.Fatal(err)
	}
	if d.RegressionTests != 1 {
		t.Fatalf("regression tests = %d, want 1", d.RegressionTests)
	}
}
