package space

import (
	"context"
	_ "embed"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed browser.cjs
var browserScript []byte

var playwrightDirCache struct {
	sync.Mutex
	dir string
}

// playwrightDir is the directory of the Playwright package the space uses for screenshots (the one
// its browser check installed Chromium for), so the verify bot's scripts load exactly that one. Empty
// when it cannot be found or a custom Playwright command (<PREFIX>PLAYWRIGHT) is set; browser.cjs then
// falls back to the workspace's own.
func playwrightDir(ctx context.Context) string {
	playwrightDirCache.Lock()
	defer playwrightDirCache.Unlock()
	if playwrightDirCache.dir != "" {
		return playwrightDirCache.dir
	}
	if os.Getenv(envPlaywright()) != "" {
		return ""
	}
	pw := playwright()
	args := []string{}
	for _, a := range pw[1:] {
		if strings.HasPrefix(a, "playwright@") {
			args = append(args, "-p", a)
		} else {
			args = append(args, a)
		}
	}
	args = append(args, "-c", `dirname "$(readlink -f "$(command -v playwright)")"`)
	out, err := runIn(ctx, os.TempDir(), 2*time.Minute, pw[0], args...)
	dir := strings.TrimSpace(lastLine(out))
	if err != nil || !filepath.IsAbs(dir) {
		return ""
	}
	if _, err := os.Stat(filepath.Join(dir, "package.json")); err != nil {
		return ""
	}
	playwrightDirCache.dir = dir
	return dir
}

// writeBrowser puts browser.cjs and its browser.json into the verify bot's output directory.
func writeBrowser(ctx context.Context, dir string) {
	conf, _ := json.Marshal(map[string]string{"playwright": playwrightDir(ctx)})
	os.WriteFile(filepath.Join(dir, "browser.json"), conf, 0o600)
	os.WriteFile(filepath.Join(dir, "browser.cjs"), browserScript, 0o600)
}
