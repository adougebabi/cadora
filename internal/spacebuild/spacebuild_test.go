package spacebuild

import (
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// shared are the packages a space links that are not part of its build id: see sources.
var shared = []string{"brand", "model", "modelhttp", "pricing", "store"}

// A package the space starts to use must be put on one of the two lists, not be left out by accident.
func TestEverySpacePackageIsAccountedFor(t *testing.T) {
	out, err := exec.Command("go", "list", "-deps", "cadora/internal/space").Output()
	if err != nil {
		t.Skipf("go list: %v", err)
	}
	known := slices.Clone(shared)
	for _, s := range sources {
		known = append(known, s.name)
	}
	for _, p := range strings.Fields(string(out)) {
		if name, ok := strings.CutPrefix(p, "cadora/internal/"); ok && !slices.Contains(known, name) {
			t.Errorf("the space uses internal/%s: add it to sources (it decides what a space does) or to shared", name)
		}
	}
}

// Every file a package builds from or embeds is in its Source.
func TestSourcesAreComplete(t *testing.T) {
	for _, s := range sources {
		dir := filepath.Join("..", s.name)
		for _, pattern := range embedded(t, dir) {
			files, _ := filepath.Glob(filepath.Join(dir, pattern))
			for _, f := range files {
				rel, _ := filepath.Rel(dir, f)
				if _, err := fs.Stat(s.fs, filepath.ToSlash(rel)); err != nil {
					t.Errorf("internal/%s/%s is not in Source", s.name, rel)
				}
			}
		}
	}
	if len(ID()) != 16 {
		t.Fatalf("id = %q", ID())
	}
}

// embedded lists *.go and the patterns of the package's go:embed lines.
func embedded(t *testing.T, dir string) []string {
	out := []string{"*.go"}
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil || len(files) == 0 {
		t.Fatalf("%s: %v", dir, err)
	}
	for _, f := range files {
		raw, _ := os.ReadFile(f)
		for _, l := range strings.Split(string(raw), "\n") {
			if p, ok := strings.CutPrefix(l, "//go:embed "); ok {
				out = append(out, strings.Fields(p)...)
			}
		}
	}
	return out
}
