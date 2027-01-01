package space

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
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
		tries = append(tries, func(ctx context.Context) store.CheckItem { return n.packageManagerItem(ctx, need.PackageManager) })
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

// packageManagerItem: a pnpm, yarn or bun that really runs. The first one on the PATH may be broken (a pnpm
// launcher whose program is gone, oracle-vps 2027-01-01): then another one on the PATH is used, or pnpm and
// yarn are installed for the space alone. Either goes into toolDir, which is first on the PATH of everything
// the space runs, so development and verification use the one that was checked.
func (n *Node) packageManagerItem(ctx context.Context, pm string) store.CheckItem {
	var broken []string
	for i, file := range executablesOnPath(pm) {
		it := toolItem(ctx, "pm", file, "--version")
		if !it.OK {
			broken = append(broken, file+" 不能运行："+it.Detail)
			continue
		}
		if i == 0 {
			return it
		}
		if err := n.pinTool(pm, file); err != nil {
			broken = append(broken, "改用 "+file+" 失败："+err.Error())
			break
		}
		it.Detail = "PATH 里排在前面的 " + pm + " 不能运行，已改用 " + file
		return it
	}
	bad := store.CheckItem{Key: "pm", Detail: "项目用 " + pm + " 装依赖，这台机器上没有 " + pm + " 命令"}
	if len(broken) > 0 {
		bad.Detail = strings.Join(broken, "；")
	}
	if pm != "pnpm" && pm != "yarn" {
		return bad
	}
	how, err := n.installPackageManager(ctx, pm)
	if err != nil {
		bad.Detail += "；自动安装失败：" + err.Error()
		return bad
	}
	return store.CheckItem{Key: "pm", OK: true, Detail: "已用 " + how + " 给空间自动安装 " + pm}
}

// installPackageManager puts a working pm into toolDir, without root: through corepack, or npm where corepack
// is missing or does not work.
func (n *Node) installPackageManager(ctx context.Context, pm string) (how string, err error) {
	dir, err := n.toolDir()
	if err != nil {
		return "", err
	}
	// Apart from toolDir, so that only an installation that works gets onto the PATH.
	root := filepath.Join(filepath.Dir(dir), "tools")
	shims := filepath.Join(root, "corepack")
	if err := os.MkdirAll(shims, 0o755); err != nil {
		return "", err
	}
	var failed []string
	for _, w := range []struct {
		how, file string
		args      []string
	}{
		{"corepack", filepath.Join(shims, pm), []string{"enable", "--install-directory", shims, pm}},
		{"npm", filepath.Join(root, "node_modules", ".bin", pm), []string{"install", "--prefix", root, "--no-audit", "--no-fund", pm}},
	} {
		if _, err := exec.LookPath(w.how); err != nil {
			failed = append(failed, "没有 "+w.how)
			continue
		}
		if out, err := runIn(ctx, root, 3*time.Minute, w.how, w.args...); err != nil {
			failed = append(failed, w.how+"："+onboard.LastLines(out, err))
			continue
		}
		// The first start through corepack downloads the package manager.
		if out, err := runIn(ctx, root, 2*time.Minute, w.file, "--version"); err != nil {
			failed = append(failed, w.how+" 装的 "+pm+" 不能运行："+onboard.LastLines(out, err))
			continue
		}
		if err := n.pinTool(pm, w.file); err != nil {
			return "", err
		}
		return w.how, nil
	}
	return "", fmt.Errorf("%s", strings.Join(failed, "；"))
}

// executablesOnPath lists every executable called name, in PATH order.
func executablesOnPath(name string) []string {
	var out []string
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if !filepath.IsAbs(dir) {
			continue
		}
		file := filepath.Join(dir, name)
		if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o111 != 0 && !slices.Contains(out, file) {
			out = append(out, file)
		}
	}
	return out
}

// toolDir holds the commands the space chose over those on the machine's PATH.
func (n *Node) toolDir() (string, error) {
	return filepath.Abs(filepath.Join(n.Dir, "space", "bin"))
}

// pinTool makes name run file in everything the space starts from now on. A launcher rather than a link:
// pnpm's own launcher finds its program relative to where it was called from.
func (n *Node) pinTool(name, file string) error {
	dir, err := n.toolDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, "."+name+".new")
	script := "#!/bin/sh\nexec '" + strings.ReplaceAll(file, "'", `'\''`) + "' \"$@\"\n"
	if err := os.WriteFile(tmp, []byte(script), 0o755); err != nil {
		return err
	}
	if err := os.Rename(tmp, filepath.Join(dir, name)); err != nil {
		return err
	}
	n.useTools()
	return nil
}

// useTools puts toolDir first on this process's PATH, which its runs inherit, once it exists.
func (n *Node) useTools() {
	dir, err := n.toolDir()
	if err != nil || !realDir(dir) {
		return
	}
	path := os.Getenv("PATH")
	if list := filepath.SplitList(path); len(list) > 0 && list[0] == dir {
		return
	}
	os.Setenv("PATH", dir+string(os.PathListSeparator)+path)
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
