package space

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"io"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// packSite keeps the regular files of the build with paths relative to it, leaves symlinks out, and
// refuses builds that are too large.
func TestPackSite(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "assets"), 0o755)
	os.WriteFile(filepath.Join(root, "index.html"), []byte("<div id=root></div>"), 0o644)
	os.WriteFile(filepath.Join(root, "assets", "app.js"), []byte("x"), 0o644)
	os.Symlink("/etc/passwd", filepath.Join(root, "assets", "leak"))
	data, err := packSite(root, 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	var names []string
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, h.Name)
	}
	sort.Strings(names)
	if len(names) != 2 || names[0] != "assets/app.js" || names[1] != "index.html" {
		t.Fatalf("packed %v", names)
	}
	big := make([]byte, 64<<10)
	rand.Read(big) // does not compress
	os.WriteFile(filepath.Join(root, "big.bin"), big, 0o644)
	if _, err := packSite(root, 16<<10); err == nil {
		t.Fatal("a build over the limit was packed")
	}
}
