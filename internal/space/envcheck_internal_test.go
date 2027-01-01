package space

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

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
	// The free space is given: on a machine that is short of it, this test failed and took every
	// verification's go-test with it (2027-01-01).
	if item := n.hostItemWith(envMinDiskBytes); !item.OK {
		t.Fatalf("enough space: %+v, want OK", item)
	}
	if item := n.hostItemWith(envMinDiskBytes - 1); item.OK || !strings.Contains(item.Detail, "只剩") {
		t.Fatalf("short of space: %+v", item)
	}
}

// A check that fails once on a busy machine is not reported; one that fails twice is. What passed is not
// run again.
func TestTryItems(t *testing.T) {
	runs := map[string]int{}
	try := func(key string, failures int) func(context.Context) store.CheckItem {
		return func(context.Context) store.CheckItem {
			runs[key]++
			return store.CheckItem{Key: key, OK: runs[key] > failures}
		}
	}
	items := tryItems(t.Context(), []func(context.Context) store.CheckItem{try("go", 0), try("pm", 1), try("browser", 9)}, time.Millisecond)
	if len(items) != 3 || !items[0].OK || !items[1].OK || items[2].OK {
		t.Fatalf("items: %+v", items)
	}
	if runs["go"] != 1 || runs["pm"] != 2 || runs["browser"] != 2 {
		t.Fatalf("runs: %v", runs)
	}
}
