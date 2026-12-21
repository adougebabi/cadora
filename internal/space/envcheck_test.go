package space

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestCheckExecutablesInventoriesPathWithoutRunningTools(t *testing.T) {
	dir := t.TempDir()
	python := filepath.Join(dir, "python3")
	if err := os.WriteFile(python, []byte("#!/bin/sh\nexit 91\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("python3", filepath.Join(dir, "python")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "npm"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := checkExecutables(t.Context(), dir); !slices.Equal(got, []string{"python", "python3"}) {
		t.Fatalf("unexpected executable inventory: %v", got)
	}
	if got := checkExecutables(t.Context(), dir+string(os.PathListSeparator)+"bin"); got != nil {
		t.Fatalf("relative PATH entry makes inventory uncertain: %v", got)
	}
}
