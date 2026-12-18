package space

import (
	"path/filepath"
	"testing"

	"cadora/internal/store"
)

func TestNeedsOf(t *testing.T) {
	for name, tc := range map[string]struct {
		f    store.RepoFacts
		want envNeeds
	}{
		"cadora: go at the root, pnpm front end in web/": {
			store.RepoFacts{Tree: []string{"go.mod", "cmd/", "web/", "web/package.json", "web/pnpm-lock.yaml"}, PreviewService: true},
			envNeeds{Go: true, Node: true, Browser: true, PackageManager: "pnpm"},
		},
		"node at the root with yarn": {
			store.RepoFacts{Tree: []string{"package.json", "yarn.lock", "src/"}},
			envNeeds{Node: true, Browser: true, PackageManager: "yarn"},
		},
		"no lockfile: packageManager field or npm": {
			store.RepoFacts{Tree: []string{"package.json"}, PackageManager: "pnpm"},
			envNeeds{Node: true, Browser: true, PackageManager: "pnpm"},
		},
		"go service only": {
			store.RepoFacts{Tree: []string{"go.mod", "main.go"}},
			envNeeds{Go: true},
		},
		"node_modules is ignored": {
			store.RepoFacts{Tree: []string{"node_modules/", "node_modules/package.json"}},
			envNeeds{},
		},
	} {
		if got := needsOf(&tc.f); got != tc.want {
			t.Errorf("%s: got %+v, want %+v", name, got, tc.want)
		}
	}
}

func TestTmpExec(t *testing.T) {
	if err := tmpExec(t.TempDir()); err != nil {
		t.Fatalf("a normal directory runs programs: %v", err)
	}
	if err := tmpExec(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("a missing directory must fail")
	}
}

func TestNodeTempDir(t *testing.T) {
	dir := t.TempDir()
	n := &Node{Dir: dir}
	got := n.tempDir()
	want := filepath.Join(dir, "space", "tmp")
	if got != want {
		t.Fatalf("tempDir() = %q, want %q", got, want)
	}
	if item := n.hostItem(); !item.OK {
		t.Fatalf("hostItem() = %+v, want OK", item)
	}
}
