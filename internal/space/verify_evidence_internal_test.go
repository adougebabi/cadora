package space

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPassNeedsEvidence(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "evidence"), 0o755)
	os.WriteFile(filepath.Join(dir, "evidence", "req.txt"), []byte("GET / 200"), 0o644)
	os.WriteFile(filepath.Join(dir, "evidence", "empty.txt"), nil, 0o644)
	for _, c := range []struct {
		name string
		v    aiCriterion
		want bool
	}{
		{"file", aiCriterion{Reason: "看到了", Evidence: []string{"evidence/req.txt"}}, true},
		{"absolute path inside", aiCriterion{Evidence: []string{dir + "/evidence/req.txt"}}, true},
		{"code reference", aiCriterion{Reason: "见 internal/store/auth.go:42"}, true},
		{"nothing", aiCriterion{Reason: "代码看起来是对的"}, false},
		{"empty file", aiCriterion{Evidence: []string{"evidence/empty.txt"}}, false},
		{"missing file", aiCriterion{Evidence: []string{"evidence/none.txt"}}, false},
		{"outside", aiCriterion{Evidence: []string{"../../etc/hostname"}}, false},
	} {
		if c.name == "code reference" && proven(dir, c.v, false) {
			t.Error("reading the code proved behaviour")
		}
		if got := proven(dir, c.v, true); got != c.want {
			t.Errorf("%s: proven = %v", c.name, got)
		}
	}
}

func TestNotBuiltIsNoProof(t *testing.T) {
	for out, want := range map[string]bool{
		"FAIL\tcadora/internal/store [build failed]":  true,
		"Error [ERR_MODULE_NOT_FOUND]: Cannot find x": true,
		"--- FAIL: TestX (0.00s)\n    want 200":       false,
	} {
		if notBuilt.MatchString(out) != want {
			t.Errorf("%q: want %v", out, want)
		}
	}
}
