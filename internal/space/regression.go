package space

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/store"
)

// Regression tests (criteria kept as tests, docs: criteria-as-tests-plan). A criterion marked keep must
// leave a test in the repository, tagged "cadora: <task> <criterion>". Verification finds the tagged tests
// among the files the task added or changed, runs them on the task branch (they must pass) and, copied
// onto the target branch, before the change (they must fail: otherwise they do not test the change). A
// guard criterion ("the other side is unchanged") holds before the change too, so its test is only run.
// The dev bot writes the test; this before/after run is what keeps it honest.

// RegressionRunner tells verification which files are regression tests and how to run some of them.
// {files} is the files (quoted, relative to the repository root), {dirs} their directories as ./dir.
type RegressionRunner struct {
	Match   string `yaml:"match"` // glob on the repository path; ** spans directories
	Run     string `yaml:"run"`
	Timeout int    `yaml:"timeout"` // seconds; 0 = 10 minutes
}

// notBuilt matches a test run that never ran: Go could not build it, or a script imports a missing module.
var notBuilt = regexp.MustCompile(`\[(build|setup) failed\]|ERR_MODULE_NOT_FOUND|Cannot find module|does not provide an export named`)

var regressionTag = regexp.MustCompile(`cadora:\s*(T-\d+)\s+([CR][0-9.]+)`)

// globMatch matches a slash path against a glob where * stays within a directory and ** spans them.
func globMatch(pattern, name string) bool {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(pattern); i++ {
		switch c := pattern[i]; {
		case strings.HasPrefix(pattern[i:], "**/"):
			b.WriteString("(?:.*/)?")
			i += 2
		case strings.HasPrefix(pattern[i:], "**"):
			b.WriteString(".*")
			i++
		case c == '*':
			b.WriteString("[^/]*")
		case c == '?':
			b.WriteString("[^/]")
		default:
			b.WriteString(regexp.QuoteMeta(string(c)))
		}
	}
	b.WriteString("$")
	ok, _ := regexp.MatchString(b.String(), name)
	return ok
}

// regressionCommand fills a runner's command with the files it is to run.
func regressionCommand(run string, files []string) string {
	quoted := make([]string, len(files))
	seen := map[string]bool{}
	var dirs []string
	for i, f := range files {
		quoted[i] = shellQuote(f)
		d := "./" + path.Dir(f)
		if path.Dir(f) == "." {
			d = "."
		}
		if !seen[d] {
			seen[d] = true
			dirs = append(dirs, shellQuote(d))
		}
	}
	return strings.NewReplacer("{files}", strings.Join(quoted, " "), "{dirs}", strings.Join(dirs, " ")).Replace(run)
}

func shellQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// taggedTests finds, among the files the task added or changed that a runner matches, the ones tagged
// for each of the task's criteria: criterion → runner index → files.
func taggedTests(ctx context.Context, work, target, taskID string, runners []RegressionRunner) map[string]map[int][]string {
	out := map[string]map[int][]string{}
	changed := gitOr(ctx, work, "-c", "core.quotepath=false", "diff", "--name-only", "--diff-filter=AM", "origin/"+target+"...HEAD")
	for _, f := range strings.Split(changed, "\n") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		ri := -1
		for i, r := range runners {
			if globMatch(r.Match, f) {
				ri = i
				break
			}
		}
		if ri < 0 {
			continue
		}
		data, err := os.ReadFile(filepath.Join(work, filepath.FromSlash(f)))
		if err != nil {
			continue
		}
		for _, m := range regressionTag.FindAllStringSubmatch(string(data), -1) {
			if m[1] != taskID {
				continue
			}
			if out[m[2]] == nil {
				out[m[2]] = map[int][]string{}
			}
			if !contains(out[m[2]][ri], f) {
				out[m[2]][ri] = append(out[m[2]][ri], f)
			}
		}
	}
	return out
}

// regressionResults checks the kept criteria's tests on the task branch (env is its running environment)
// and on the target branch. Each kept criterion gets one result, "regress-<criterion>".
func (n *Node) regressionResults(ctx context.Context, spec store.RunSpec, work string, r *Recipe, env *verifyEnv, rep *reporter) []flow.CheckResult {
	if len(spec.Keep) == 0 {
		return nil
	}
	if len(r.Regression) == 0 {
		rep.log("有要留回归测试的验收标准，但验收配方没有 regression 一节，跳过回归测试检查")
		return nil
	}
	rep.activity("检查回归测试")
	tests := taggedTests(ctx, work, spec.Repo.Target, spec.TaskID, r.Regression)
	timeout := func(ru RegressionRunner) time.Duration {
		if ru.Timeout > 0 {
			return time.Duration(ru.Timeout) * time.Second
		}
		return 10 * time.Minute
	}
	runAll := func(e *verifyEnv, byRunner map[int][]string) (bool, string) {
		idx := make([]int, 0, len(byRunner))
		for i := range byRunner {
			idx = append(idx, i)
		}
		sort.Ints(idx)
		for _, i := range idx {
			ok, tail, err := e.shell(ctx, regressionCommand(r.Regression[i].Run, byRunner[i]), timeout(r.Regression[i]), rep)
			if err != nil || !ok {
				return false, tail
			}
		}
		return true, ""
	}
	var out []flow.CheckResult
	needBase := map[string]map[int][]string{}
	for _, c := range spec.Keep {
		res := flow.CheckResult{ID: "regress-" + c.ID, Criteria: []string{c.ID}}
		byRunner := tests[c.ID]
		switch ok, tail := runAll(env, byRunner); {
		case len(byRunner) == 0:
			res.Status = "fail"
			res.Summary = fmt.Sprintf("没有为 %s 留回归测试：在仓库里按验收配方 regression 一节的位置写一个测试，并在文件里标注 cadora: %s %s", c.ID, spec.TaskID, c.ID)
		case !ok:
			res.Status, res.Summary, res.Output = "fail", "回归测试在改动后没有通过："+lastLine(tail), tail
		case c.Guard:
			res.Status, res.Summary = "pass", "回归测试通过（守护型，不要求改动前失败）"
		default:
			res.Status = "pass"
			needBase[c.ID] = byRunner
		}
		out = append(out, res)
	}
	if len(needBase) > 0 {
		n.regressionBefore(ctx, spec, work, r, needBase, runAll, out, rep)
	}
	return out
}

// regressionBefore copies the new tests onto the target branch and runs them there: a test that passes
// before the change does not test it, and its criterion fails.
func (n *Node) regressionBefore(ctx context.Context, spec store.RunSpec, work string, r *Recipe, needBase map[string]map[int][]string,
	runAll func(*verifyEnv, map[int][]string) (bool, string), out []flow.CheckResult, rep *reporter) {
	rep.activity("在改动前的代码上跑新的回归测试")
	bare := filepath.Join(n.reposRoot(), store.RepoCacheName(spec.Repo.URL))
	targetSHA := strings.TrimSpace(gitOr(ctx, bare, "rev-parse", "origin/"+spec.Repo.Target))
	base := filepath.Join(n.Dir, "space", "work", spec.RunID+"-regress")
	lock := n.repoLock(bare)
	lock.Lock()
	os.RemoveAll(base)
	_, addErr := git(ctx, bare, "worktree", "add", "-q", "-f", "--detach", base, targetSHA)
	lock.Unlock()
	if targetSHA == "" || addErr != nil {
		rep.log(fmt.Sprintf("准备改动前的工作区失败，回归测试只验了改动后：%v", addErr))
		return
	}
	defer func() {
		lock.Lock()
		git(context.WithoutCancel(ctx), bare, "worktree", "remove", "--force", base)
		lock.Unlock()
	}()
	for _, byRunner := range needBase {
		for _, files := range byRunner {
			for _, f := range files {
				data, err := os.ReadFile(filepath.Join(work, filepath.FromSlash(f)))
				if err != nil {
					continue
				}
				dst := filepath.Join(base, filepath.FromSlash(f))
				os.MkdirAll(filepath.Dir(dst), 0o755)
				os.WriteFile(dst, data, 0o644)
			}
		}
	}
	env, broken := startEnv(ctx, base, r, rep)
	defer env.stop()
	if broken != nil {
		rep.log("改动前的代码起不来服务，回归测试只验了改动后：" + broken.Summary)
		return
	}
	for i := range out {
		id := strings.TrimPrefix(out[i].ID, "regress-")
		byRunner, ok := needBase[id]
		if !ok {
			continue
		}
		passed, tail := runAll(env, byRunner)
		if passed {
			out[i].Status = "fail"
			out[i].Summary = fmt.Sprintf("%s 的回归测试在改动前的代码上也能通过，说明它没测到这次的改动：让它断言这次新增或修好的行为（守护型标准除外）", id)
		} else if notBuilt.MatchString(tail) {
			// The test names code this change adds, so it cannot even build before it: that says nothing about
			// whether it tests the behaviour. The AI verify bot reads it and judges the criterion.
			out[i].Status = "unverified"
			out[i].Summary = "回归测试改动后通过；改动前编译不过（引用了这次新增的代码），不能证明它测到了行为，以验收 bot 的判断为准"
		} else {
			out[i].Summary = "回归测试改动后通过、改动前失败"
		}
	}
}
