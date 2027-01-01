package space

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"cadora/internal/brand"
	"cadora/internal/onboard"
	"cadora/internal/store"
)

// Environment check (docs/cadora-direction.md, B1): when a space checks a project, it also checks that it
// can build, test and take screenshots for it, so the first task does not fail on a missing tool. What the
// project needs is read from its files (go.mod, package.json and lockfiles, the verification recipe); what
// can be installed without root is installed on the spot (the Playwright browser, pnpm/yarn via corepack),
// the rest is reported with the command to fix it.

const envMinDiskBytes = 5 << 30 // below this, worktrees and builds start failing

// envNeeds is what a project needs on a space, read from the repository facts.
type envNeeds struct {
	Go, Node, Browser bool
	PackageManager    string // npm, pnpm, yarn, bun; "" when no Node project
}

var lockManagers = map[string]string{
	"pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lockb": "bun", "bun.lock": "bun",
	"package-lock.json": "npm", "npm-shrinkwrap.json": "npm",
}

// needsOf reads the needs from the top two levels of the repository (facts.Tree) and its recipe.
func needsOf(f *store.RepoFacts) envNeeds {
	var n envNeeds
	if f == nil {
		return n
	}
	pkgDirs := map[string]bool{}
	managers := map[string]string{}
	for _, e := range f.Tree {
		if strings.HasSuffix(e, "/") || strings.Contains(e, "node_modules") {
			continue
		}
		dir, file := path.Split(e)
		switch {
		case file == "go.mod":
			n.Go = true
		case file == "package.json":
			pkgDirs[dir] = true
		case lockManagers[file] != "":
			managers[dir] = lockManagers[file]
		}
	}
	if len(pkgDirs) > 0 {
		n.Node = true
		dirs := make([]string, 0, len(pkgDirs))
		for d := range pkgDirs {
			dirs = append(dirs, d)
		}
		sort.Strings(dirs) // "" (the root) first
		for _, d := range dirs {
			if m := managers[d]; m != "" {
				n.PackageManager = m
				break
			}
		}
		n.PackageManager = firstNonEmptyStr(n.PackageManager, f.PackageManager, "npm")
	}
	// Screenshots need a browser whenever there is a front end to look at.
	n.Browser = n.Node || f.PreviewService
	return n
}

// envAgain is how long a failed item waits before it is tried once more: a busy machine can time out once.
const envAgain = 20 * time.Second

// envItems checks this machine for what the project needs, installing what it safely can.
func (n *Node) envItems(ctx context.Context, f *store.RepoFacts) []store.CheckItem {
	need := needsOf(f)
	var tries []func(context.Context) store.CheckItem
	if need.Go {
		tries = append(tries, func(ctx context.Context) store.CheckItem { return toolItem(ctx, "go", "go", "version") })
	}
	if need.Node || need.Browser {
		tries = append(tries, func(ctx context.Context) store.CheckItem { return toolItem(ctx, "node", "node", "--version") })
	}
	if need.Node && need.PackageManager != "npm" {
		tries = append(tries, func(ctx context.Context) store.CheckItem { return packageManagerItem(ctx, need.PackageManager) })
	}
	if need.Browser {
		tries = append(tries, n.browserItem)
	}
	tries = append(tries, func(context.Context) store.CheckItem { return n.hostItem() })
	items := tryItems(ctx, tries, envAgain)
	for _, it := range items {
		if it.Key == "browser" && ctx.Err() == nil {
			// One answer for the whole space: what this check found also opens or closes the way for runs that
			// need a browser, instead of waiting for the space's own hourly try (browsercheck.go).
			n.setBrowser(it)
		}
	}
	return items
}

// tryItems runs the checks; those that failed are believed only after they failed again a little later.
func tryItems(ctx context.Context, tries []func(context.Context) store.CheckItem, again time.Duration) []store.CheckItem {
	items := make([]store.CheckItem, len(tries))
	failed := false
	for i, try := range tries {
		items[i] = try(ctx)
		failed = failed || !items[i].OK
	}
	if !failed || !sleepCtx(ctx, again) {
		return items
	}
	for i, try := range tries {
		if !items[i].OK {
			items[i] = try(ctx)
		}
	}
	return items
}

func toolItem(ctx context.Context, key, name string, args ...string) store.CheckItem {
	if _, err := exec.LookPath(name); err != nil {
		return store.CheckItem{Key: key, Detail: "这台机器上没有 " + name + " 命令"}
	}
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(cctx, name, args...).CombinedOutput(); err != nil {
		return store.CheckItem{Key: key, Detail: onboard.LastLines(string(out), err)}
	}
	return store.CheckItem{Key: key, OK: true}
}

// checkExecutables inventories the same PATH inherited by verification without invoking any tools.
// Relative PATH entries depend on the check's working directory, so they make absence uncertain.
func checkExecutables(parent context.Context, searchPath string) []string {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	if searchPath == "" {
		return nil
	}
	names := map[string]bool{}
	for _, dir := range strings.Split(searchPath, string(os.PathListSeparator)) {
		if ctx.Err() != nil || !filepath.IsAbs(dir) {
			return nil
		}
		entries, err := os.ReadDir(dir)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil
		}
		for _, entry := range entries {
			if ctx.Err() != nil {
				return nil
			}
			name := entry.Name()
			if names[name] || entry.IsDir() {
				continue
			}
			info, err := os.Stat(filepath.Join(dir, name))
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return nil
			}
			if info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0 {
				names[name] = true
			}
		}
	}
	out := make([]string, 0, len(names))
	for name := range names {
		out = append(out, name)
	}
	sort.Strings(out)
	if raw, err := json.Marshal(out); err != nil || len(raw) > store.CheckExecutablesMaxBytes || ctx.Err() != nil {
		return nil
	}
	return out
}

// packageManagerItem: pnpm, yarn or bun on the PATH. pnpm and yarn come with Node's corepack, which can put
// them in ~/.local/bin without root when that directory is on the PATH.
func packageManagerItem(ctx context.Context, pm string) store.CheckItem {
	if _, err := exec.LookPath(pm); err == nil {
		return toolItem(ctx, "pm", pm, "--version")
	}
	missing := store.CheckItem{Key: "pm", Detail: "项目用 " + pm + " 装依赖，这台机器上没有 " + pm + " 命令"}
	if pm != "pnpm" && pm != "yarn" {
		return missing
	}
	if _, err := exec.LookPath("corepack"); err != nil {
		return missing
	}
	home, _ := os.UserHomeDir()
	bin := filepath.Join(home, ".local", "bin")
	if !onPath(bin) {
		missing.Detail += "（可以用 corepack 装，但 " + bin + " 不在 PATH 里，没有自动装）"
		return missing
	}
	os.MkdirAll(bin, 0o755)
	cctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	if out, err := exec.CommandContext(cctx, "corepack", "enable", "--install-directory", bin, pm).CombinedOutput(); err != nil {
		missing.Detail += "；用 corepack 自动安装失败：" + onboard.LastLines(string(out), err)
		return missing
	}
	item := toolItem(ctx, "pm", pm, "--version")
	if item.OK {
		item.Detail = "已用 corepack 自动安装到 " + bin
	}
	return item
}

func onPath(dir string) bool {
	for _, p := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.Clean(p) == filepath.Clean(dir) {
			return true
		}
	}
	return false
}

// browserItem takes a real screenshot with the same Playwright the verifier uses. A missing browser is
// installed (no root needed) and tried again; missing system libraries need the person.
func (n *Node) browserItem(ctx context.Context) store.CheckItem {
	if _, err := exec.LookPath("npx"); err != nil && os.Getenv(envPlaywright()) == "" {
		return store.CheckItem{Key: "browser", Detail: "截图要用 Playwright，需要先装 node（含 npx）"}
	}
	dir, err := os.MkdirTemp(filepath.Join(n.Dir, "space"), "envcheck-")
	if err != nil {
		return store.CheckItem{Key: "browser", Detail: err.Error()}
	}
	defer os.RemoveAll(dir)
	shot := func() (string, error) {
		file := filepath.Join(dir, "check.png")
		pw := playwright()
		out, err := runIn(ctx, dir, 3*time.Minute, pw[0], append(pw[1:], "screenshot", "--viewport-size=375,812", "data:text/html,<p>cadora</p>", file)...)
		if err == nil {
			if st, serr := os.Stat(file); serr != nil || st.Size() == 0 {
				err = fmt.Errorf("没有生成截图")
			}
		}
		return out, err
	}
	out, err := shot()
	if err == nil {
		return store.CheckItem{Key: "browser", OK: true}
	}
	installed := ""
	if browserMissing(out) {
		pw := playwright()
		iout, ierr := runIn(ctx, dir, 10*time.Minute, pw[0], append(pw[1:], "install", "chromium")...)
		if ierr != nil {
			return store.CheckItem{Key: "browser", Detail: "缺浏览器，自动安装失败：" + onboard.LastLines(iout, ierr)}
		}
		installed = "已自动安装 Chromium"
		if out, err = shot(); err == nil {
			return store.CheckItem{Key: "browser", OK: true, Detail: installed}
		}
	}
	return store.CheckItem{Key: "browser", Detail: strings.TrimPrefix(installed+"；", "；") + "截图失败：" + onboard.LastLines(out, err)}
}

func browserMissing(out string) bool {
	return strings.Contains(out, "Executable doesn't exist") || strings.Contains(out, "playwright install") ||
		strings.Contains(out, "browserType.launch: Executable")
}

func envPlaywright() string { return brand.EnvPrefix + "PLAYWRIGHT" }

func runIn(ctx context.Context, dir string, timeout time.Duration, name string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, name, args...)
	cmd.Dir = dir
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// tempDir returns a writable directory under the space's data directory so cadora and its child
// processes avoid relying on the system /tmp (which may be noexec or restricted). Falls back to
// os.TempDir() when no space directory is configured.
func (n *Node) tempDir() string {
	if n == nil || n.Dir == "" {
		return os.TempDir()
	}
	dir := filepath.Join(n.Dir, "space", "tmp")
	if os.MkdirAll(dir, 0o755) == nil {
		return dir
	}
	return os.TempDir()
}

// hostItem: the temporary directory lets programs run (go test builds its binaries there) and the data
// directory has room for worktrees and builds.
func (n *Node) hostItem() store.CheckItem { return n.hostItemWith(diskFree(n.Dir)) }

// hostItemWith is hostItem with the free space (bytes, -1 unknown) given.
func (n *Node) hostItemWith(free int64) store.CheckItem {
	var problems []string
	tmp := n.tempDir()
	if err := tmpExec(tmp); err != nil {
		problems = append(problems, fmt.Sprintf("临时目录 %s 不能执行程序（%v），go test 等会失败：请检查目录权限或挂载选项（noexec）", tmp, err))
	}
	if free >= 0 && free < envMinDiskBytes {
		problems = append(problems, fmt.Sprintf("数据目录 %s 只剩 %.1f GB，低于 %d GB，工作区和构建会失败", n.Dir, float64(free)/(1<<30), envMinDiskBytes>>30))
	}
	if len(problems) > 0 {
		return store.CheckItem{Key: "host", Detail: strings.Join(problems, "\n")}
	}
	return store.CheckItem{Key: "host", OK: true}
}
