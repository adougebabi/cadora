package space

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The first pnpm on the PATH is a launcher whose program is gone: the space finds or installs one that works,
// and everything it starts afterwards, also after a restart, uses that one.
func TestBrokenPackageManager(t *testing.T) {
	const broken = "#!/bin/sh\nexec /nowhere/pnpm \"$@\"\n"
	const good = "#!/bin/sh\necho 12.0.0\n"
	const fails = "#!/bin/sh\necho no network >&2\nexit 1\n"
	// The install directory is corepack's third argument and npm's third.
	const corepack = "#!/bin/sh\nprintf '#!/bin/sh\\necho 12.0.0\\n' > \"$3/pnpm\"\nchmod +x \"$3/pnpm\"\n"
	const npm = "#!/bin/sh\nmkdir -p \"$3/node_modules/.bin\"\nprintf '#!/bin/sh\\necho 12.0.0\\n' > \"$3/node_modules/.bin/pnpm\"\nchmod +x \"$3/node_modules/.bin/pnpm\"\n"
	for name, tc := range map[string]struct {
		first, second map[string]string
		ok            bool
		detail        string
	}{
		"another one on the PATH works": {map[string]string{"pnpm": broken}, map[string]string{"pnpm": good}, true, "已改用"},
		"corepack installs it":          {map[string]string{"pnpm": broken, "corepack": corepack}, nil, true, "corepack"},
		"npm when corepack fails":       {map[string]string{"pnpm": broken, "corepack": fails, "npm": npm}, nil, true, "npm"},
		"none at all":                   {map[string]string{"corepack": corepack}, nil, true, "corepack"},
		"nothing helps":                 {map[string]string{"pnpm": broken, "corepack": fails, "npm": fails}, nil, false, "不能运行"},
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			path := ""
			for dir, files := range map[string]map[string]string{"a": tc.first, "b": tc.second} {
				os.Mkdir(filepath.Join(root, dir), 0o755)
				for f, body := range files {
					if err := os.WriteFile(filepath.Join(root, dir, f), []byte(body), 0o755); err != nil {
						t.Fatal(err)
					}
				}
			}
			// Only what the scripts need, so no real pnpm of this machine helps.
			os.Mkdir(filepath.Join(root, "sys"), 0o755)
			for _, c := range []string{"mkdir", "chmod"} {
				real, err := exec.LookPath(c)
				if err != nil {
					t.Skip(err)
				}
				os.Symlink(real, filepath.Join(root, "sys", c))
			}
			path = strings.Join([]string{filepath.Join(root, "a"), filepath.Join(root, "b"), filepath.Join(root, "sys")}, string(os.PathListSeparator))
			t.Setenv("PATH", path)
			n := &Node{Dir: filepath.Join(root, "it's data")}
			it := n.packageManagerItem(t.Context(), "pnpm")
			if it.OK != tc.ok || !strings.Contains(it.Detail, tc.detail) {
				t.Fatalf("item: %+v", it)
			}
			if !tc.ok {
				if os.Getenv("PATH") != path {
					t.Fatal("PATH changed for nothing")
				}
				return
			}
			os.Setenv("PATH", path) // a restart
			n.useTools()
			n.useTools()
			if out, err := exec.Command("pnpm", "--version").CombinedOutput(); err != nil || strings.TrimSpace(string(out)) != "12.0.0" {
				t.Fatalf("pnpm after a restart: %s %v", out, err)
			}
			if strings.Count(os.Getenv("PATH"), filepath.Join("space", "bin")) != 1 {
				t.Fatalf("PATH: %s", os.Getenv("PATH"))
			}
			if again := n.packageManagerItem(t.Context(), "pnpm"); !again.OK || again.Detail != "" {
				t.Fatalf("second check: %+v", again)
			}
		})
	}
}
