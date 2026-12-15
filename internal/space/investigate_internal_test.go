package space

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeReport(t *testing.T, dir, conclusion string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "report.json"), []byte(`{"conclusion":"`+conclusion+`"}`), 0o600); err != nil {
		t.Fatal(err)
	}
}

// C4: a report in the agreed directory is read from there, even when a fallback also has one.
func TestReadReportAgreedPathWins(t *testing.T) {
	tmp := t.TempDir()
	work := filepath.Join(tmp, "space", "work", "R-1")
	out := work + "-investigation"
	writeReport(t, out, "约定路径")
	writeReport(t, work, "工作目录")
	writeReport(t, filepath.Join(tmp, "runs", "R-1", "investigation"), "旧路径")
	inv, dir, err := readReport(out, (&Node{Dir: tmp}).investigationFallbacks("R-1", work)...)
	if err != nil || dir != out || inv.Conclusion != "约定路径" {
		t.Fatalf("readReport = %+v %q %v", inv, dir, err)
	}
}

// C1: when the agreed directory has no report, the run's working directory (or its -investigation
// sibling) is used.
func TestReadReportFallsBackToWorkDir(t *testing.T) {
	tmp0 := t.TempDir()
	n := &Node{Dir: tmp0}
	work := filepath.Join(tmp0, "space", "work", "R-1")
	for _, dir := range n.investigationFallbacks("R-1", work) {
		os.RemoveAll(filepath.Join(tmp0, "space"))
		writeReport(t, dir, "在 "+dir)
		inv, got, err := readReport(work+"-investigation", n.investigationFallbacks("R-1", work)...)
		if err != nil || got != dir || inv.Conclusion != "在 "+dir {
			t.Fatalf("%q: readReport = %+v %q %v", dir, inv, got, err)
		}
	}
}

// C3: with no report anywhere the error is one short sentence.
func TestReadReportMissingIsShort(t *testing.T) {
	tmp := t.TempDir()
	_, _, err := readReport(filepath.Join(tmp, "out"), (&Node{Dir: tmp}).investigationFallbacks("R-1", filepath.Join(tmp, "work"))...)
	if err == nil || err.Error() != "没有写出 report.json" {
		t.Fatalf("err = %v", err)
	}
}

// C2: the report directory sits under the work root (shared with the engine), is emptied and writable
// before the run; when it cannot be prepared the error names the directory and the permission problem.
func TestInvestigationDirPermissions(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write anywhere")
	}
	tmp := t.TempDir()
	n := &Node{Dir: tmp}
	workRoot := filepath.Join(tmp, "space", "work")
	os.MkdirAll(workRoot, 0o755)
	stale := filepath.Join(workRoot, "R-1-investigation", "report.json")
	writeReport(t, filepath.Dir(stale), "上一次的")

	out, err := n.investigationDir(filepath.Join(workRoot, "R-1"))
	if err != nil || out != filepath.Join(workRoot, "R-1-investigation") {
		t.Fatalf("writable: %q %v", out, err)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatalf("a stale report survived: %v", err)
	}
	if fi, err := os.Stat(filepath.Join(out, "evidence")); err != nil || !fi.IsDir() || fi.Mode().Perm()&0o200 == 0 {
		t.Fatalf("evidence dir: %v", err)
	}

	os.Chmod(workRoot, 0o555)
	defer os.Chmod(workRoot, 0o755)
	_, err = n.investigationDir(filepath.Join(workRoot, "R-2"))
	if err == nil || !strings.Contains(err.Error(), "报告目录") || !strings.Contains(err.Error(), "不可写") || !strings.Contains(err.Error(), "permission denied") {
		t.Fatalf("unwritable: %v", err)
	}
}
