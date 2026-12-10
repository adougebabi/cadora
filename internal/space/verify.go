package space

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"gopkg.in/yaml.v3"

	"cadora/internal/flow"
	"cadora/internal/store"
)

// Recipe is a project's verification recipe (<repo>/.cadora/recipes/verify.yaml). M2 runs script checks;
// services, screenshots and baselines come in M4.
//
//	setup: ["npm ci"]
//	checks:
//	  - id: unit
//	    run: npm test
//	    criteria: [C1]
//	    timeout: 300        # seconds, default 600
//	pre_merge: [unit]       # rerun before merging when the target branch moved
type Recipe struct {
	Setup    []string      `yaml:"setup"`
	Checks   []RecipeCheck `yaml:"checks"`
	PreMerge []string      `yaml:"pre_merge"`
}

type RecipeCheck struct {
	ID       string   `yaml:"id"`
	Run      string   `yaml:"run"`
	Criteria []string `yaml:"criteria"`
	Timeout  int      `yaml:"timeout"`
}

// loadRecipe reads the recipe from the target branch, never from the task branch: the dev agent must not be
// able to change the checks its own work is judged by. ok=false when the project has none.
func loadRecipe(ctx context.Context, work, target string) (*Recipe, bool, error) {
	out, err := git(ctx, work, "show", "origin/"+target+":"+flow.RecipePath)
	if err != nil {
		if strings.Contains(out, "does not exist") || strings.Contains(out, "exists on disk, but not in") {
			return nil, false, nil
		}
		return nil, false, err
	}
	raw := []byte(out)
	var r Recipe
	if err := yaml.Unmarshal(raw, &r); err != nil {
		return nil, true, fmt.Errorf("验收配方格式不对：%v", err)
	}
	for i, c := range r.Checks {
		if c.ID == "" {
			r.Checks[i].ID = fmt.Sprintf("check-%d", i+1)
		}
		if strings.TrimSpace(c.Run) == "" {
			return nil, true, fmt.Errorf("验收配方里的检查 %s 没有 run 命令", r.Checks[i].ID)
		}
	}
	return &r, true, nil
}

// runShell runs one recipe command in its own process group, with a timeout, keeping the output's tail.
func runShell(ctx context.Context, dir, command string, timeout time.Duration, rep *reporter) (ok bool, tail string, err error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.Command("sh", "-c", command)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "CI=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	out := &lineTail{max: 40, rep: rep}
	cmd.Stdout, cmd.Stderr = out, out
	if err := cmd.Start(); err != nil {
		return false, "", err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case werr := <-done:
		out.flush()
		if werr != nil {
			var ee *exec.ExitError
			if errors.As(werr, &ee) {
				return false, out.String(), nil
			}
			return false, out.String(), werr
		}
		return true, out.String(), nil
	case <-ctx.Done():
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		<-done
		out.flush()
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return false, out.String() + fmt.Sprintf("\n（超过 %v 没跑完，已停止）", timeout), nil
		}
		return false, out.String(), ctx.Err()
	}
}

// runChecks runs setup and the selected checks; ids=nil runs all.
func runChecks(ctx context.Context, work string, r *Recipe, ids []string, rep *reporter) ([]flow.CheckResult, error) {
	var results []flow.CheckResult
	for i, cmd := range r.Setup {
		rep.activity("准备：" + shortCmd(cmd))
		ok, tail, err := runShell(ctx, work, cmd, 15*time.Minute, rep)
		if err != nil {
			return nil, err
		}
		if !ok {
			return append(results, flow.CheckResult{ID: fmt.Sprintf("setup-%d", i+1), Status: "error", Summary: "准备步骤失败：" + shortCmd(cmd), Output: tail}), nil
		}
	}
	for _, c := range r.Checks {
		if ids != nil && !containsStr(ids, c.ID) {
			continue
		}
		rep.activity("检查 " + c.ID)
		timeout := time.Duration(c.Timeout) * time.Second
		if timeout <= 0 {
			timeout = 10 * time.Minute
		}
		ok, tail, err := runShell(ctx, work, c.Run, timeout, rep)
		if err != nil {
			return nil, err
		}
		res := flow.CheckResult{ID: c.ID, Status: "pass", Criteria: c.Criteria}
		if !ok {
			res.Status, res.Summary, res.Output = "fail", lastLine(tail), tail
		}
		rep.log(fmt.Sprintf("检查 %s：%s", c.ID, res.Status))
		results = append(results, res)
	}
	return results, nil
}

// verify runs the recipe against the task branch.
func (n *Node) verify(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	rep.activity("准备验收")
	work, base, err := n.prepare(ctx, spec, rep, true)
	if err != nil {
		return store.RunResult{Outcome: "failed", Summary: "准备验收失败：" + err.Error()}
	}
	recipe, ok, err := loadRecipe(ctx, work, spec.Repo.Target)
	if err != nil {
		return store.RunResult{Outcome: "failed", Summary: err.Error()}
	}
	if !ok {
		rep.log("这个项目还没有验收配方（" + flow.RecipePath + "）")
		return store.RunResult{Outcome: "succeeded", Summary: "没有验收配方", NoRecipe: true, HeadSHA: base}
	}
	checks, err := runChecks(ctx, work, recipe, nil, rep)
	if err != nil {
		return store.RunResult{Outcome: "failed", Summary: "运行检查出错：" + err.Error()}
	}
	return store.RunResult{Outcome: "succeeded", Summary: fmt.Sprintf("跑了 %d 项检查", len(checks)), Checks: checks, HeadSHA: base}
}

// integrate lands the task branch on the target: rebase onto the latest target, rerun pre-merge checks
// if the target moved, then push (direct) or open and merge a pull request (pr, via gh).
func (n *Node) integrate(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	rep.activity("准备合并")
	work, base, err := n.prepare(ctx, spec, rep, true)
	if err != nil {
		return failed("准备合并失败：%v", err)
	}
	target := "origin/" + spec.Repo.Target
	mergeBase := strings.TrimSpace(gitOr(ctx, work, "merge-base", "HEAD", target))
	targetHead := strings.TrimSpace(gitOr(ctx, work, "rev-parse", target))
	moved := mergeBase != targetHead
	if moved {
		rep.activity("rebase 到最新的 " + spec.Repo.Target)
		if _, err := git(ctx, work, "rebase", "-q", target); err != nil {
			files := strings.Fields(gitOr(ctx, work, "diff", "--name-only", "--diff-filter=U"))
			git(ctx, work, "rebase", "--abort")
			if len(files) == 0 {
				return failed("rebase 失败：%v", err)
			}
			rep.log("冲突文件：" + strings.Join(files, "、"))
			return store.RunResult{Outcome: "failed", Summary: "rebase 时有冲突", Conflict: true, ConflictFiles: files, BaseSHA: base}
		}
		if recipe, ok, err := loadRecipe(ctx, work, spec.Repo.Target); err == nil && ok && len(recipe.PreMerge) > 0 {
			checks, err := runChecks(ctx, work, recipe, recipe.PreMerge, rep)
			if err != nil {
				return failed("运行合并前检查出错：%v", err)
			}
			for _, c := range checks {
				if c.Status != "pass" {
					return store.RunResult{Outcome: "failed", Summary: "合并前检查没通过", Checks: checks}
				}
			}
		}
	}
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	rep.activity("推送任务分支")
	if _, err := git(ctx, work, "push", "-q", "--force-with-lease", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
		return failed("推送任务分支失败：%v", err)
	}
	switch spec.Merge.Mode {
	case "direct":
		rep.activity("推送到 " + spec.Repo.Target)
		// A plain push only fast-forwards: if the target moved again meanwhile it is rejected and the run retries.
		if _, err := git(ctx, work, "push", "-q", "origin", "HEAD:refs/heads/"+spec.Repo.Target); err != nil {
			return failed("推送到 %s 失败（可能刚有别的提交，重试即可）：%v", spec.Repo.Target, err)
		}
	default: // pr
		if _, err := exec.LookPath("gh"); err != nil {
			return failed("这台空间上没有 gh，无法走 PR；装好并登录 gh，或在项目设置里把合并方式改成「直接推送」")
		}
		rep.activity("创建 PR")
		title := fmt.Sprintf("%s: %s", spec.TaskID, spec.Title)
		if out, err := ghRun(ctx, work, "pr", "create", "--base", spec.Repo.Target, "--head", spec.Repo.Branch, "--title", title, "--body", "由 Cadora 合并："+spec.TaskID); err != nil && !strings.Contains(out, "already exists") {
			return failed("创建 PR 失败：%s", strings.TrimSpace(out))
		}
		rep.activity("合并 PR")
		if out, err := ghRun(ctx, work, "pr", "merge", spec.Repo.Branch, "--rebase"); err != nil {
			return failed("合并 PR 失败：%s", strings.TrimSpace(out))
		}
		git(ctx, work, "fetch", "-q", "origin")
		head = strings.TrimSpace(gitOr(ctx, work, "rev-parse", target))
	}
	return store.RunResult{Outcome: "succeeded", Summary: "已合并到 " + spec.Repo.Target, Merged: true, MergeSHA: head, BaseSHA: base, HeadSHA: head}
}

func ghRun(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "gh", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func containsStr(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func shortCmd(c string) string {
	r := []rune(strings.TrimSpace(c))
	if len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return string(r)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}

// lineTail keeps the last lines of output and forwards complete lines to the run log.
type lineTail struct {
	max     int
	lines   []string
	partial string
	rep     *reporter
}

func (t *lineTail) Write(p []byte) (int, error) {
	t.partial += string(p)
	for {
		i := strings.IndexByte(t.partial, '\n')
		if i < 0 {
			break
		}
		t.push(t.partial[:i])
		t.partial = t.partial[i+1:]
	}
	return len(p), nil
}

func (t *lineTail) push(l string) {
	t.lines = append(t.lines, l)
	if len(t.lines) > t.max {
		t.lines = t.lines[len(t.lines)-t.max:]
	}
	if t.rep != nil {
		t.rep.log(l)
	}
}

func (t *lineTail) flush() {
	if t.partial != "" {
		t.push(t.partial)
		t.partial = ""
	}
}

func (t *lineTail) String() string { return strings.Join(t.lines, "\n") }
