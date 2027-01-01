package space

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"cadora/internal/model"
)

// A check learns which files the change touches; the baseline rerun on the target branch is cached per
// change, since such a check runs a different part of the suite for each change.
func TestChecksGetTheChangedFiles(t *testing.T) {
	t.Setenv(ChangedFilesEnv, "stale/inherited/path")
	e := &verifyEnv{changed: []string{"web/src/pages/space.tsx", "README.md"}}
	if !slices.Contains(e.environ(context.Background()), ChangedFilesEnv+"=web/src/pages/space.tsx\nREADME.md") {
		t.Fatalf("env: %v", e.environ(context.Background()))
	}
	if env := (&verifyEnv{}).environ(context.Background()); slices.ContainsFunc(env, func(s string) bool {
		return len(s) > len(ChangedFilesEnv) && s[:len(ChangedFilesEnv)] == ChangedFilesEnv
	}) {
		t.Fatal("set although the change is not known")
	}
	r, c := &Recipe{raw: []byte("checks: []")}, model.Check{ID: "e2e-regression"}
	if baselineKey("abc", r, c, []string{"a"}) == baselineKey("abc", r, c, []string{"b"}) || baselineKey("abc", r, c, nil) != baselineKey("abc", r, c, nil) {
		t.Fatal("baseline key does not follow the change")
	}
}

// The daily audit's whole-suite run reads what the runner wrote to E2E_REPORT, and says so when it wrote
// nothing.
func TestFullRegressionReadsTheReport(t *testing.T) {
	dir := t.TempDir()
	report := filepath.Join(dir, "r.json")
	e := &verifyEnv{work: dir, extraEnv: []string{"E2E_REPORT=" + report}}
	rep := newReporter(nil, "", nil)
	cmd := `printf '{"total":81,"failed":[{"file":"web/e2e/regression/a.mjs","output":"boom"}]}' > "$E2E_REPORT"; exit 1`
	r := runFullRegression(context.Background(), e, cmd, 30, report, rep)
	if r.Total != 81 || len(r.Failed) != 1 || r.Failed[0].Output != "boom" || r.Error != "" {
		t.Fatalf("report: %+v", r)
	}
	os.Remove(report)
	if r := runFullRegression(context.Background(), e, "echo broken; exit 3", 30, report, rep); r.Error == "" || !strings.Contains(r.Error, "broken") {
		t.Fatalf("no report: %+v", r)
	}
}
