package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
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

func TestDesignScreenshotNotReady(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "space"), 0o700); err != nil {
		t.Fatal(err)
	}
	playwright := filepath.Join(dir, "playwright")
	script := `#!/bin/sh
set -eu
test "$1" = screenshot
case "$2" in --viewport-size=375,812|--viewport-size=1280,900) ;; *) exit 2 ;; esac
test "$3" = --wait-for-selector
test "$4" = '[data-message-id]'
test "$5" = --timeout
test "$6" = 5000
test "$7" = --full-page
test "$8" = 'http://127.0.0.1/#/p/cadora/group'
echo 'TimeoutError: page.waitForSelector: Timeout 5000ms exceeded.' >&2
exit 1
`
	if err := os.WriteFile(playwright, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv(envPlaywrightKey(), playwright)
	n := &Node{Dir: dir}
	env := &verifyEnv{work: dir, baseURL: "http://127.0.0.1"}
	path := "/#/p/cadora/group"
	specs := buildDesignScreenshots([]string{path}, map[string]string{path: "[data-message-id]"})
	rep := &reporter{}
	shots, failures := n.screenshots(context.Background(), env, "test", specs, rep)
	if len(shots) != 0 || len(failures) != 2 {
		t.Fatalf("shots = %+v, failures = %q", shots, failures)
	}
	for i, width := range []string{"375px", "1280px"} {
		for _, want := range []string{"截图未就绪", path, width, "5000ms", "[data-message-id]"} {
			if !strings.Contains(failures[i], want) {
				t.Errorf("failure %q missing %q, log = %+v", failures[i], want, rep.buf)
			}
		}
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

	specs := buildDesignScreenshots(pages, map[string]string{"/#/inbox": " .inbox-item "})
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
	if specs[1].ReadySelector != ".inbox-item" || specs[0].ReadySelector != "" {
		t.Fatalf("readiness selectors did not match page paths: %+v", specs)
	}

	if _, ok := readDesignPages(filepath.Join(t.TempDir(), "missing.txt")); ok {
		t.Fatal("missing pages.txt should return ok=false")
	}
}
