package space

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/store"
)

// Use cases on the space (store/usecase.go): the space runs the script itself and reads its exit code. What
// the bot says about it does not count.

const usecaseTimeout = 5 * time.Minute

// readUsecase reads the script a bot left in dir; missing says why there is none that could run.
func readUsecase(dir string) (files map[string]string, missing string) {
	files = map[string]string{}
	total := 0
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "node_modules" {
				return fmt.Errorf("不要带 node_modules")
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return fmt.Errorf("%s 不是普通文件", rel)
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if total += int(info.Size()); total > store.UsecaseMaxBytes {
			return fmt.Errorf("文件总共超过 %d KB", store.UsecaseMaxBytes>>10)
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		files[filepath.ToSlash(rel)] = string(raw)
		return nil
	})
	if os.IsNotExist(err) || err == nil && strings.TrimSpace(files[store.UsecaseEntry]) == "" {
		return nil, "没有写用例脚本 usecase/" + store.UsecaseEntry
	}
	if err != nil {
		return nil, "用例脚本不能用：" + err.Error()
	}
	return files, ""
}

// runUsecase runs a script against env, whose services run the code checked out in work.
func (n *Node) runUsecase(ctx context.Context, env *verifyEnv, work string, files map[string]string, rep *reporter) store.UsecaseRun {
	broke := func(why string) store.UsecaseRun {
		return store.UsecaseRun{Files: files, Code: 2, Output: why}
	}
	root := filepath.Join(n.Dir, "space", "tmp")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return broke(err.Error())
	}
	dir, err := os.MkdirTemp(root, "usecase-")
	if err != nil {
		return broke(err.Error())
	}
	defer os.RemoveAll(dir)
	tmp := filepath.Join(dir, ".tmp")
	if err := os.Mkdir(tmp, 0o700); err != nil {
		return broke(err.Error())
	}
	for name, content := range files {
		if !filepath.IsLocal(filepath.FromSlash(name)) {
			return broke("文件名不对：" + name)
		}
		p := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			return broke(err.Error())
		}
		if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
			return broke(err.Error())
		}
	}
	writeBrowser(ctx, dir)
	environ := append(env.environ(ctx), "USECASE_DIR="+dir, "USECASE_REPO="+work, "USECASE_TMP="+tmp)
	rep.activity("照用例做一遍")
	r, err := runShell(ctx, dir, "sh "+store.UsecaseEntry, environ, usecaseTimeout, rep)
	if err != nil {
		return broke(err.Error())
	}
	out := store.UsecaseRun{Files: files, Code: r.exit, Output: r.tail}
	if r.timedOut {
		out.Code, out.Output = 2, r.tail+fmt.Sprintf("\n（超过 %v 没做完）", usecaseTimeout)
	} else if r.exit != store.UsecaseMet && r.exit != store.UsecaseNotMet {
		out.Code = 2
	}
	rep.log(fmt.Sprintf("用例脚本：%s", usecaseMeaning(out.Code)))
	return out
}

func usecaseMeaning(code int) string {
	switch code {
	case store.UsecaseMet:
		return "看到了用例说的结果"
	case store.UsecaseNotMet:
		return "没看到用例说的结果"
	default:
		return "脚本或环境出错，没能做完"
	}
}

func usecaseCheck(r store.UsecaseRun) flow.CheckResult {
	c := flow.CheckResult{ID: store.UsecaseCheckID, Criteria: []string{store.UsecaseCriterion}, Status: "pass", Summary: "照用例做了一遍，" + usecaseMeaning(r.Code)}
	switch r.Code {
	case store.UsecaseMet:
	case store.UsecaseNotMet:
		c.Status, c.Output = "fail", r.Output
	default:
		// Not held against the change.
		c.Status, c.Cause, c.Output = "error", flow.CauseEnv, r.Output
	}
	return c
}

// newUsecase takes the script the verify bot wrote for a feature that did not exist before: it has to pass on
// the task branch and must not pass on the old code, or it proves nothing.
func (n *Node) newUsecase(ctx context.Context, spec store.RunSpec, work string, r *Recipe, env *verifyEnv, rep *reporter) (flow.CheckResult, *store.UsecaseRun) {
	files, missing := readUsecase(filepath.Join(n.runDir(spec.RunID), "verdict", "usecase"))
	unproven := func(why string) flow.CheckResult {
		rep.log(why)
		return flow.CheckResult{ID: store.UsecaseCheckID, Criteria: []string{store.UsecaseCriterion}, Status: "unverified", Summary: why}
	}
	if missing != "" {
		return unproven(missing), nil
	}
	res := n.runUsecase(ctx, env, work, files, rep)
	check := usecaseCheck(res)
	if check.Status != "pass" {
		return check, nil
	}
	rep.activity("在改动前的代码上照用例做一遍")
	base, sha, drop, err := n.targetWorktree(ctx, spec, "usecase")
	if err != nil {
		return unproven("准备改动前的代码失败，不能证明用例脚本有效：" + err.Error()), nil
	}
	defer drop()
	old, broken := startEnv(ctx, base, r, rep)
	defer old.stop()
	if broken != nil {
		return unproven("改动前的代码起不来服务，不能证明用例脚本有效：" + broken.Summary), nil
	}
	if before := n.runUsecase(ctx, old, base, files, rep); before.Code == store.UsecaseMet {
		return unproven("用例脚本在改动前的代码上也能通过，说明它没有验到这次做的功能"), nil
	}
	check.Summary = "照用例做了一遍：现在能做到，改动前做不到"
	res.SHA = sha
	return check, &res
}

// targetWorktree checks the target branch out next to the run's own directory.
func (n *Node) targetWorktree(ctx context.Context, spec store.RunSpec, suffix string) (dir, sha string, drop func(), err error) {
	bare := filepath.Join(n.reposRoot(), store.RepoCacheName(spec.Repo.URL))
	raw, err := git(ctx, bare, "rev-parse", "--verify", "origin/"+spec.Repo.Target+"^{commit}")
	if err != nil {
		return "", "", nil, err
	}
	sha = strings.TrimSpace(raw)
	dir = filepath.Join(n.Dir, "space", "work", spec.RunID+"-"+suffix)
	drop, err = n.detachedWorktree(ctx, bare, dir, sha)
	return dir, sha, drop, err
}

func (n *Node) detachedWorktree(ctx context.Context, cache, dir, sha string) (drop func(), err error) {
	lock := n.repoLock(cache)
	lock.Lock()
	defer lock.Unlock()
	os.RemoveAll(dir)
	git(ctx, cache, "worktree", "prune")
	if _, err := git(ctx, cache, "worktree", "add", "-q", "-f", "--detach", dir, sha); err != nil {
		return nil, err
	}
	return func() {
		lock.Lock()
		defer lock.Unlock()
		os.RemoveAll(dir)
		git(context.WithoutCancel(ctx), cache, "worktree", "prune")
	}, nil
}

// reproduce runs the script the repro task wrote on the old code, which is what work has checked out.
func (n *Node) reproduce(ctx context.Context, env *verifyEnv, work, out string, rep *reporter) *store.UsecaseRun {
	files, missing := readUsecase(filepath.Join(out, "usecase"))
	if missing != "" {
		return &store.UsecaseRun{Code: 2, Missing: missing}
	}
	if env == nil {
		env = &verifyEnv{work: work}
	}
	r := n.runUsecase(ctx, env, work, files, rep)
	r.SHA = strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	return &r
}

// replayUsecases runs use cases on the target branch: after a merge, and every day.
func (n *Node) replayUsecases(parent context.Context, w store.UsecaseWant) {
	ctx, cancel := context.WithTimeout(parent, 40*time.Minute)
	defer cancel()
	report := n.runUsecases(ctx, w)
	if parent.Err() != nil {
		return // stopping: the control plane asks again
	}
	if _, err := n.call(context.WithoutCancel(ctx), "POST", "/projects/"+w.ProjectID+"/usecases", report, nil); err != nil {
		n.Log.Printf("use cases %s: %v", w.ProjectID, err)
	}
}

func (n *Node) runUsecases(ctx context.Context, w store.UsecaseWant) store.UsecaseReport {
	rep := newReporter(n, "", func() {})
	out := store.UsecaseReport{Results: map[string]store.UsecaseRun{}}
	for id := range w.Cases {
		out.Tasks = append(out.Tasks, id)
	}
	failed := func(why string) store.UsecaseReport {
		out.Error = why
		return out
	}
	cache, err := n.cache(ctx, w.Repo, nil)
	if err != nil {
		return failed("拉取仓库失败：" + err.Error())
	}
	raw, err := git(ctx, cache, "rev-parse", "--verify", "refs/remotes/origin/"+w.Target+"^{commit}")
	if err != nil {
		return failed("目标分支 " + w.Target + " 不可用")
	}
	out.Head = strings.TrimSpace(raw)
	work := filepath.Join(n.Dir, "space", "work", "usecases-"+safeName(w.ProjectID+"-"+w.Target))
	drop, err := n.detachedWorktree(ctx, cache, work, out.Head)
	if err != nil {
		return failed("准备工作区失败：" + err.Error())
	}
	defer drop()
	recipe, _, err := loadRecipe(ctx, work, w.Target)
	if err != nil {
		return failed("验收配方有问题：" + err.Error())
	}
	if recipe == nil {
		recipe = &Recipe{}
	}
	release := n.acquireHeavy(ctx, nil, "重放用例")
	defer release()
	env, broken := startEnv(ctx, work, recipe, rep)
	defer env.stop()
	if broken != nil {
		return failed("服务没有起来：" + firstNonEmptyStr(broken.Output, broken.Summary))
	}
	for id, files := range w.Cases {
		if ctx.Err() != nil {
			break
		}
		r := n.runUsecase(ctx, env, work, files, rep)
		if r.Code != store.UsecaseMet && ctx.Err() == nil {
			r = n.runUsecase(ctx, env, work, files, rep) // once more: one bad moment is not a broken feature
		}
		r.Files = nil
		out.Results[id] = r
	}
	return out
}
