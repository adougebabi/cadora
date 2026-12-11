package space

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPreviewServiceSelection(t *testing.T) {
	r := &Recipe{
		Services: []Service{
			{Name: "api", Start: "go run ."},
			{Name: "preview", Start: "vite preview --port {{port}}"},
		},
	}
	sv, ok := previewService(r)
	if !ok || sv.Name != "preview" {
		t.Fatalf("got %+v ok=%v, want preview", sv, ok)
	}

	rFirst := &Recipe{
		Services: []Service{
			{Name: "web", Start: "vite --port {{port}}"},
			{Name: "worker", Start: "go run ./worker"},
		},
	}
	sv, ok = previewService(rFirst)
	if !ok || sv.Name != "web" {
		t.Fatalf("fallback first service: got %+v ok=%v, want web", sv, ok)
	}

	if _, ok := previewService(&Recipe{}); ok {
		t.Fatal("empty recipe should have no preview service")
	}
	if _, ok := previewService(nil); ok {
		t.Fatal("nil recipe should have no preview service")
	}
}

func TestReadDesignPagesAndScreenshotSpecs(t *testing.T) {
	p := filepath.Join(t.TempDir(), "pages.txt")
	content := "\n/\n  /#/inbox  \n#/p/cc/settings\n/#/inbox\n/p/cc/settings\n"
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	pages, ok := readDesignPages(p)
	if !ok {
		t.Fatal("expected pages to be read")
	}
	wantPages := []string{"/", "/#/inbox", "/#/p/cc/settings", "/p/cc/settings"}
	if len(pages) != len(wantPages) {
		t.Fatalf("pages = %v, want %v", pages, wantPages)
	}
	for i := range wantPages {
		if pages[i] != wantPages[i] {
			t.Errorf("pages[%d] = %q, want %q", i, pages[i], wantPages[i])
		}
	}

	specs := buildDesignScreenshots(pages)
	if len(specs) != 4 {
		t.Fatalf("specs = %+v", specs)
	}
	wantNames := []string{"home", "inbox", "p-cc-settings", "p-cc-settings-2"}
	for i, sp := range specs {
		if sp.Name != wantNames[i] {
			t.Errorf("specs[%d].Name = %q, want %q", i, sp.Name, wantNames[i])
		}
		if len(sp.Viewports) != 2 || sp.Viewports[0] != 375 || sp.Viewports[1] != 1280 {
			t.Errorf("specs[%d].Viewports = %v, want [375 1280]", i, sp.Viewports)
		}
	}

	if _, ok := readDesignPages(filepath.Join(t.TempDir(), "missing.txt")); ok {
		t.Fatal("missing pages.txt should return ok=false")
	}
}
