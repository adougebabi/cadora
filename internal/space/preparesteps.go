package space

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"cadora/internal/brand"
	"cadora/internal/store"
)

// A project can list fixed steps a dev run needs before the engine starts — installing dependencies,
// downloading data — in <repo>/.cadora/recipes/prepare.yaml, so the agent does not spend tokens (and luck)
// on them. The format follows the verify recipe's setup:
//
//	setup: ["npm ci"]           # run in order in the working directory; the first failure fails the run
//	timeout: 900                # seconds per step (default 15 minutes)
//	env: { NODE_ENV: development }
//
// The file is read from the working directory (the task branch), so a task can add or fix its own steps.
// When a rework run reuses the previous run's directory, the steps run again only if prepare.yaml or a
// lock file (package-lock.json, pnpm-lock.yaml, go.sum …) changed since they last succeeded there.

// PreparePath is where a project's dev-run preparation lives in its repository.
var PreparePath = brand.RepoDir + "/recipes/prepare.yaml"

const (
	defaultPrepareTimeout = 15 * time.Minute
	maxPrepareTimeout     = 2 * time.Hour
)

// lockFiles are the dependency lock files whose change makes a reused directory prepare again.
var lockFiles = []string{
	"package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock",
	"go.sum", "Cargo.lock", "poetry.lock", "uv.lock", "Pipfile.lock", "requirements.txt",
	"Gemfile.lock", "composer.lock", "pubspec.lock", "mix.lock", "gradle.lockfile",
}

// PrepareRecipe is the parsed prepare.yaml.
type PrepareRecipe struct {
	Setup   []string          `yaml:"setup"`
	Timeout int               `yaml:"timeout"` // seconds per step
	Env     map[string]string `yaml:"env"`
	raw     []byte
}

func (r *PrepareRecipe) stepTimeout() time.Duration {
	if r.Timeout <= 0 {
		return defaultPrepareTimeout
	}
	return min(time.Duration(r.Timeout)*time.Second, maxPrepareTimeout)
}

// loadPrepare reads prepare.yaml from the working directory; ok=false when there is none (or it lists no steps).
func loadPrepare(work string) (*PrepareRecipe, bool, error) {
	var raw []byte
	var err error
	for _, dir := range append([]string{brand.RepoDir}, brand.RepoDirAliases...) {
		if raw, err = os.ReadFile(filepath.Join(work, dir, "recipes", "prepare.yaml")); err == nil {
			break
		}
	}
	if err != nil {
		if os.IsNotExist(err) {
			return nil, false, nil
		}
		return nil, false, err
	}
	var r PrepareRecipe
	if err := yaml.Unmarshal(raw, &r); err != nil {
		return nil, true, fmt.Errorf("%s 格式不对：%v", PreparePath, err)
	}
	steps := r.Setup[:0]
	for _, s := range r.Setup {
		if strings.TrimSpace(s) != "" {
			steps = append(steps, s)
		}
	}
	r.Setup = steps
	r.raw = raw
	return &r, len(steps) > 0, nil
}

// prepareKey fingerprints what the steps depend on: prepare.yaml itself and every tracked lock file.
func prepareKey(ctx context.Context, work string, r *PrepareRecipe) string {
	var specs []string
	for _, f := range lockFiles {
		specs = append(specs, f, ":(glob)**/"+f)
	}
	out := gitOr(ctx, work, append([]string{"ls-files", "-s", "--"}, specs...)...)
	lines := strings.Split(strings.TrimSpace(out), "\n")
	sort.Strings(lines)
	h := sha256.New()
	h.Write(r.raw)
	h.Write([]byte{0})
	for _, l := range lines {
		h.Write([]byte(l + "\n"))
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
}

func (r *PrepareRecipe) environ(ctx context.Context) (env []string, shown []string) {
	env = append(dependencyEnviron(ctx), "CI=1")
	shown = []string{"CI=1"}
	keys := make([]string, 0, len(r.Env))
	for k := range r.Env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		env = append(env, k+"="+r.Env[k])
		shown = append(shown, k+"="+r.Env[k])
	}
	return env, shown
}

// runPrepare runs the project's preparation steps in work before the engine starts. It returns a
// non-empty failure summary (the failing command and why) when the run must fail.
func (n *Node) runPrepare(ctx context.Context, spec store.RunSpec, work string, rep *reporter) string {
	r, ok, err := loadPrepare(work)
	if err != nil {
		return "准备步骤读不出来：" + err.Error()
	}
	if !ok {
		return ""
	}
	dir := filepath.Base(work)
	key := prepareKey(ctx, work, r)
	if rec, found := n.record(dir); found && rec.Prepared == key {
		rep.log(fmt.Sprintf("跳过准备步骤：复用的工作目录上次已准备过，%s 和锁文件都没变", PreparePath))
		return ""
	} else if found && rec.Prepared != "" {
		rep.log(fmt.Sprintf("%s 或锁文件变了，重新执行准备步骤", PreparePath))
	}
	n.setPrepared(dir, "")

	env, shown := r.environ(ctx)
	timeout := r.stepTimeout()
	rep.log(fmt.Sprintf("执行准备步骤（%s，共 %d 步，单步限时 %v）；环境变量：%s", PreparePath, len(r.Setup), timeout, strings.Join(shown, " ")))
	for i, step := range r.Setup {
		rep.activity(fmt.Sprintf("准备 %d/%d：%s", i+1, len(r.Setup), shortCmd(step)))
		rep.log("$ " + step)
		started := time.Now()
		res, err := runShell(ctx, work, step, env, timeout, rep)
		var why string
		switch {
		case err != nil && ctx.Err() != nil:
			return "" // canceled or out of time: execute reports it
		case err != nil:
			why = "没能启动：" + err.Error()
		case res.timedOut:
			why = fmt.Sprintf("超过 %v 没跑完，已停止", timeout)
		case res.exit != 0:
			why = fmt.Sprintf("退出码 %d", res.exit)
			if last := lastLine(res.tail); last != "" {
				why += "，" + firstLine(last, "")
			}
		}
		if why != "" {
			n.Log.Printf("%s: prepare step %d (%s) failed: %s", spec.RunID, i+1, step, why)
			return fmt.Sprintf("准备步骤 %d/%d 失败：%s（%s）", i+1, len(r.Setup), step, why)
		}
		rep.log(fmt.Sprintf("准备 %d/%d 完成（%s）", i+1, len(r.Setup), time.Since(started).Round(time.Second)))
	}
	n.setPrepared(dir, key)
	return ""
}

// record returns the reuse record of a working directory.
func (n *Node) record(dir string) (workRecord, bool) {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	for _, r := range n.loadReuse() {
		if r.Dir == dir {
			return r, true
		}
	}
	return workRecord{}, false
}

// setPrepared records the fingerprint the directory was last prepared with ("" = not prepared).
func (n *Node) setPrepared(dir, key string) {
	n.recMu.Lock()
	defer n.recMu.Unlock()
	list := n.loadReuse()
	for i := range list {
		if list[i].Dir == dir {
			if list[i].Prepared == key {
				return
			}
			list[i].Prepared = key
			n.saveReuse(list)
			return
		}
	}
}
