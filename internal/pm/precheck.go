package pm

import (
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// Before tasks are created, every check with a run command is looked at once, without running it: a
// directory it cd's into or a path it reads must exist on the target branch, and the command-line tool it
// starts must be available on the spaces. Only certain failures stop a task; anything unclear passes.

// precheckTimeout bounds the precheck; when it runs out the checks pass.
var precheckTimeout = 5 * time.Second

// precheckFailure is one check that cannot run as written.
type precheckFailure struct {
	Task     string `json:"task"`
	Check    string `json:"check"`
	Command  string `json:"command"`
	ExitCode int    `json:"exitCode"`
	Output   string `json:"output"` // the error output's tail, as sh would print it
	Reason   string `json:"reason"`
}

// precheckEnv is what the precheck knows about where the checks will run.
type precheckEnv struct {
	repo    *store.TargetPaths // nil: no current inventory, paths are not checked
	missing map[string]string  // tool → why the spaces do not have it
}

// precheckTasks looks at the run commands of the tasks about to be created. It returns nil when they all
// pass, when nothing can be told, or when looking takes longer than precheckTimeout.
func (t *tools) precheckTasks(batch []store.NewTask) []precheckFailure {
	if !slices.ContainsFunc(batch, func(nt store.NewTask) bool {
		return slices.ContainsFunc(nt.Checks, func(c model.Check) bool { return strings.TrimSpace(c.Run) != "" })
	}) {
		return nil
	}
	done := make(chan []precheckFailure, 1)
	go func() {
		env := t.precheckEnv()
		var out []precheckFailure
		for _, nt := range batch {
			for _, c := range nt.Checks {
				if f := precheckCommand(env, c.Run, nt.Areas); f != nil {
					f.Task, f.Check = nt.Title, c.ID
					out = append(out, *f)
				}
			}
		}
		done <- out
	}()
	select {
	case out := <-done:
		return out
	case <-time.After(precheckTimeout):
		return nil
	}
}

func (t *tools) precheckEnv() precheckEnv {
	var env precheckEnv
	env.repo, _ = t.st.TargetRepositoryPaths(t.projectID)
	checks, err := t.st.ProjectChecks(t.projectID)
	if err != nil {
		return env
	}
	pkg := ""
	if f, err := t.st.RepoFacts(t.projectID); err == nil && f != nil {
		pkg = f.PackageManager
	}
	// Which tools each item of a space's environment check speaks for.
	toolsOf := map[string][]string{"go": {"go", "gofmt"}, "node": {"node", "npm", "npx"}}
	if pkg == "pnpm" || pkg == "yarn" || pkg == "bun" {
		toolsOf["pm"] = []string{pkg}
	}
	seen, ok, why := map[string]bool{}, map[string]bool{}, map[string]string{}
	for _, c := range checks {
		if c.Pending {
			continue
		}
		for _, it := range c.Items {
			for _, tool := range toolsOf[it.Key] {
				seen[tool] = true
				if it.OK {
					ok[tool] = true
				} else if why[tool] == "" {
					why[tool] = fmt.Sprintf("空间 %s 的环境检查：%s", c.SpaceName, strings.TrimSpace(it.Detail))
				}
			}
		}
	}
	env.missing = map[string]string{}
	for tool := range seen {
		// Missing only when every space that looked says so: verification may run on any of them.
		if !ok[tool] {
			env.missing[tool] = why[tool]
		}
	}
	return env
}

// shellKeywords start constructs whose control flow the precheck does not follow.
var shellKeywords = []string{"if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "function", "{", "}"}

// writers create or change the paths they name, so those paths need not exist beforehand.
var writers = []string{"mkdir", "touch", "tee", "cp", "mv", "ln", "rm", "git", "install", "rsync", "tar", "unzip", "curl", "wget"}

// precheckCommand returns why command certainly fails as written, or nil. areas are the paths the task is
// expected to change: a path there may be created by the task itself.
func precheckCommand(env precheckEnv, command string, areas []string) *precheckFailure {
	command = strings.TrimSpace(command)
	if command == "" {
		return nil
	}
	segs := splitCommand(command)
	for _, s := range segs {
		if slices.Contains(shellKeywords, programOf(s.text)) {
			return nil
		}
	}
	cwd, known := "", true // the directory the next segment runs in, relative to the repository root
	var stack []string
	var created []string
	for i, s := range segs {
		text := strings.TrimSpace(s.text)
		sub := strings.HasPrefix(text, "(")
		if sub {
			stack = append(stack, cwd)
			text = strings.TrimSpace(strings.TrimPrefix(text, "("))
		}
		end := strings.HasSuffix(text, ")") && !strings.HasSuffix(text, "$()") && strings.Count(text, "(") < strings.Count(text, ")")
		if end {
			text = strings.TrimSpace(strings.TrimSuffix(text, ")"))
		}
		next := ""
		if i+1 < len(segs) {
			next = segs[i+1].op
		}
		// A failure decides the exit code only when the shell does not go on past it: not inside a pipeline
		// (only the last command's status counts), not before || (which handles it), not after || (which
		// runs only sometimes), and not in the background.
		certain := !strings.HasPrefix(text, "!") && s.op != "||" && s.op != "|" && next != "||" && next != "|" && next != "&"
		program := programOf(text)
		if certain && known {
			if f := precheckSegment(env, text, program, cwd, created, areas); f != nil {
				f.Command = command
				return f
			}
		}
		switch {
		case program == "cd":
			if dir, ok := cdTarget(text); ok && known {
				cwd = path.Clean(path.Join(cwd, dir))
				if cwd == "." {
					cwd = ""
				}
			} else {
				known = false
			}
		case slices.Contains(writers, program):
			for _, p := range store.CheckCommandPaths(text) {
				created = append(created, path.Clean(path.Join(cwd, p)))
			}
			for _, w := range strings.Fields(text)[1:] {
				if !strings.HasPrefix(w, "-") {
					created = append(created, path.Clean(path.Join(cwd, strings.Trim(w, `"'`))))
				}
			}
		}
		if end && len(stack) > 0 {
			cwd, stack = stack[len(stack)-1], stack[:len(stack)-1]
		}
	}
	return nil
}

func precheckSegment(env precheckEnv, text, program, cwd string, created, areas []string) *precheckFailure {
	if program == "" {
		return nil
	}
	if why, ok := env.missing[program]; ok {
		return &precheckFailure{ExitCode: 127, Output: "sh: 1: " + program + ": not found",
			Reason: fmt.Sprintf("命令要用 %s，但做验收的空间上没有这个命令（%s）", program, why)}
	}
	if env.repo == nil || slices.Contains(writers, program) {
		return nil
	}
	for _, p := range store.CheckCommandPaths(outputRedirect.ReplaceAllString(text, " ")) {
		rel := path.Clean(path.Join(cwd, p))
		if strings.HasPrefix(rel, "../") || rel == ".." || store.RepositoryPathExists(env.repo.Paths, rel) || under(rel, created) || under(rel, areas) {
			continue
		}
		f := &precheckFailure{}
		basis := fmt.Sprintf("依据：空间 %s 在 %s 上报的 %s 分支文件清单", env.repo.Space, time.UnixMilli(env.repo.At).Format("01-02 15:04"), env.repo.Branch)
		if env.repo.Head != "" {
			basis += "（提交 " + shortHead(env.repo.Head) + "）"
		}
		kind := "路径"
		if !strings.Contains(path.Base(rel), ".") || program == "cd" {
			kind = "目录"
		}
		where := rel
		if cwd != "" {
			where = fmt.Sprintf("%s（在 %s 下的 %s）", rel, cwd, p)
		}
		f.Reason = fmt.Sprintf("仓库的 %s 分支上没有%s %s，这条检查跑不起来，跟任务做得好不好无关。%s", env.repo.Branch, kind, where, basis)
		switch program {
		case "cd":
			f.ExitCode, f.Output = 2, "sh: 1: cd: can't cd to "+p
		case "grep", "egrep", "fgrep", "rg":
			f.ExitCode, f.Output = 2, program+": "+p+": No such file or directory"
		case "ls":
			f.ExitCode, f.Output = 2, "ls: cannot access '"+p+"': No such file or directory"
		case "test", "[":
			f.ExitCode, f.Output = 1, "（test 不输出内容，路径不存在时退出码为 1）"
		case "go":
			f.ExitCode, f.Output = 1, "pattern "+p+": lstat "+p+": no such file or directory\nFAIL\t"+p+" [setup failed]\nFAIL"
		case ".", "source":
			f.ExitCode, f.Output = 2, "sh: 1: "+program+": cannot open "+p+": No such file"
		default:
			f.ExitCode, f.Output = 1, program+": "+p+": No such file or directory"
		}
		return f
	}
	return nil
}

// outputRedirect matches output redirections (2>/dev/null, >out.txt, 2>&1, &>log): their targets are written,
// not read, and their file descriptor numbers are not paths.
var outputRedirect = regexp.MustCompile(`(^|\s)(\d*>>?|&>>?)(&\d+|\s*[^\s;&|<>()]+)`)

// under tells whether p is one of dirs or inside one of them.
func under(p string, dirs []string) bool {
	for _, d := range dirs {
		d = path.Clean(strings.TrimPrefix(strings.TrimSpace(d), "./"))
		if d == "" || d == "." {
			continue
		}
		if p == d || strings.HasPrefix(p, d+"/") {
			return true
		}
	}
	return false
}

func shortHead(h string) string {
	if len(h) > 7 {
		return h[:7]
	}
	return h
}

// cdTarget is the directory a plain `cd dir` goes to; ok is false when it cannot be told statically.
func cdTarget(text string) (string, bool) {
	f := strings.Fields(text)
	if len(f) != 2 {
		return "", false
	}
	dir := strings.Trim(f[1], `"'`)
	if dir == "" || dir == "-" || strings.ContainsAny(dir, "$`~*?[") || strings.HasPrefix(dir, "/") {
		return "", false
	}
	return dir, true
}

// programOf is the command a segment starts, skipping variable assignments and `!`.
func programOf(text string) string {
	for _, w := range strings.Fields(strings.TrimLeft(strings.TrimSpace(text), "(")) {
		if w == "!" || (strings.Contains(w, "=") && !strings.HasPrefix(w, "-")) {
			continue
		}
		w = strings.Trim(w, `"'`)
		if strings.ContainsAny(w, "$`") {
			return ""
		}
		return path.Base(w)
	}
	return ""
}

type cmdSegment struct {
	op   string // what joins it to the previous segment: "", "&&", "||", ";", "|", "&", "\n"
	text string
}

// splitCommand splits a shell command at &&, ||, ;, |, & and newlines outside quotes and $(…).
func splitCommand(command string) []cmdSegment {
	var segs []cmdSegment
	var cur strings.Builder
	op := ""
	var quote rune
	depth := 0
	rs := []rune(command)
	flush := func(next string) {
		segs = append(segs, cmdSegment{op: op, text: cur.String()})
		cur.Reset()
		op = next
	}
	for i := 0; i < len(rs); i++ {
		r := rs[i]
		switch {
		case quote != 0:
			if r == '\\' && quote == '"' && i+1 < len(rs) {
				cur.WriteRune(r)
				i++
				r = rs[i]
			} else if r == quote {
				quote = 0
			}
		case r == '\\' && i+1 < len(rs):
			cur.WriteRune(r)
			i++
			r = rs[i]
		case r == '\'' || r == '"' || r == '`':
			quote = r
		case r == '$' && i+1 < len(rs) && rs[i+1] == '(':
			depth++
			cur.WriteString("$(")
			i++
			continue
		case r == ')' && depth > 0:
			depth--
		case depth > 0:
		case (r == '&' || r == '|') && i+1 < len(rs) && rs[i+1] == r:
			flush(string([]rune{r, r}))
			i++
			continue
		case r == ';' || r == '|' || r == '&' || r == '\n':
			if r == '&' && (strings.HasSuffix(cur.String(), ">") || (i+1 < len(rs) && rs[i+1] == '>')) {
				break // 2>&1, &>file
			}
			flush(string(r))
			continue
		}
		cur.WriteRune(r)
	}
	flush("")
	out := segs[:0]
	for _, s := range segs {
		if strings.TrimSpace(s.text) != "" {
			out = append(out, s)
		}
	}
	return out
}

// precheckError is the plain-language refusal PM gets when checks would fail as written.
func precheckError(fails []precheckFailure) string {
	var b strings.Builder
	fmt.Fprintf(&b, "派工前预检没通过，这批任务都没有建、没有排队：%d 条检查按现在的写法一定跑不起来。", len(fails))
	for _, f := range fails {
		fmt.Fprintf(&b, "\n- 「%s」的检查 %s：%s\n  命令：%s\n  退出码：%d\n  错误输出：%s", f.Task, f.Check, f.Reason, f.Command, f.ExitCode, f.Output)
	}
	b.WriteString("\n（预检没有真的执行命令，退出码和错误输出是按 sh 在验收环境里的行为推算的。）" +
		"\n改成仓库里真实存在的路径、或撤掉这条检查交给验收 bot 判断后重新建。确认命令没问题（比如这次任务本身就会新建这个目录）时，把理由填进 precheck_ok 再建一次，预检就跳过。")
	return b.String()
}
