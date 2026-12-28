package pm

import (
	"context"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// Before tasks are created, look for missing files, tools or services without running checks.
// Files explicitly declared by the task may first appear in the submitted code.

// precheckTimeout bounds the precheck; when it runs out the checks pass.
var precheckTimeout = 5 * time.Second

// precheckFailure is one check that cannot run as written.
type precheckFailure struct {
	Task     string `json:"task"`
	Check    string `json:"check"`
	Command  string `json:"command"`
	ExitCode int    `json:"exitCode,omitempty"`
	Output   string `json:"output,omitempty"` // the error output's tail, as sh would print it
	Reason   string `json:"reason"`
}

// precheckEnv is what the precheck knows about where the checks will run.
type precheckEnv struct {
	repo  *store.TargetPaths // nil: no current inventory, paths are not checked
	tools []store.VerificationToolReport
}

// precheckTasks looks at the checks of the tasks about to be created. It returns nil when they all
// pass, when nothing can be told, or when looking takes longer than precheckTimeout.
func (t *tools) precheckTasks(batch []store.NewTask, createdFiles [][]string) []precheckFailure {
	if !slices.ContainsFunc(batch, func(nt store.NewTask) bool {
		return slices.ContainsFunc(nt.Checks, func(c model.Check) bool { return strings.TrimSpace(c.Run) != "" || c.HTTP != nil })
	}) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), precheckTimeout)
	defer cancel()
	done := make(chan []precheckFailure, 1)
	go func() {
		repo, _ := t.st.TargetRepositoryPaths(t.projectID)
		tools, _ := t.st.VerificationToolReports(ctx, t.projectID)
		env := precheckEnv{repo: repo, tools: tools}
		var out []precheckFailure
		for i, nt := range batch {
			for _, c := range nt.Checks {
				if ctx.Err() != nil {
					return
				}
				if f := precheckCheck(env, c, createdFiles[i]); f != nil {
					f.Task, f.Check = nt.Title, c.ID
					out = append(out, *f)
				}
			}
		}
		done <- out
	}()
	select {
	case out := <-done:
		if ctx.Err() == nil {
			return out
		}
	case <-ctx.Done():
	}
	return nil
}

// declaredFiles accepts only literal repository-relative files. A declaration of a
// file also makes its parent directories available to commands such as cd.
func declaredFiles(files []string) ([]string, error) {
	var out []string
	for _, raw := range files {
		name := strings.TrimSpace(raw)
		rel := path.Clean(name)
		if rel == "." || rel == ".." || strings.HasPrefix(rel, "../") || path.IsAbs(name) ||
			strings.HasSuffix(name, "/") || strings.ContainsAny(name, "*?[]\\\r\n") {
			return nil, fmt.Errorf("creates 要逐个写仓库相对文件路径：%q", raw)
		}
		out = append(out, rel)
	}
	slices.Sort(out)
	return slices.Compact(out), nil
}

var serviceURLVar = regexp.MustCompile(`\$(?:\{(BASE_URL(?:_[A-Z0-9_]+)?)(?:\}|[:?+-])|(BASE_URL(?:_[A-Z0-9_]+)?)\b)`)

func precheckCheck(env precheckEnv, c model.Check, files []string) *precheckFailure {
	if env.repo != nil && !env.repo.HasService {
		input := c.Run
		missing := ""
		if c.HTTP != nil {
			input = c.HTTP.URL
			if strings.Contains(input, "{{port") || !(strings.HasPrefix(input, "https://") || strings.HasPrefix(input, "http://")) {
				missing = "HTTP 检查需要配方启动服务"
			}
		} else {
			for _, match := range serviceURLVar.FindAllStringSubmatch(c.Run, -1) {
				name := match[1] + match[2]
				if !strings.Contains(c.Run, name+"=") {
					missing = "命令需要配方提供 " + name
					break
				}
			}
			if strings.Contains(c.Run, "{{port:") {
				missing = "命令需要配方提供服务端口"
			}
		}
		if missing != "" {
			return &precheckFailure{Command: input, Reason: fmt.Sprintf("%s 分支的验收配方没有可用的预览服务；%s。请改用可独立运行的检查，或先补建验收配方。", env.repo.Branch, missing)}
		}
	}
	if c.HTTP != nil {
		return nil
	}
	return precheckCommand(env, c.Run, files)
}

var literalTool = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$`)

// sh can resolve builtins without consulting PATH. Include common extensions used by sh implementations.
var shellBuiltins = strings.Fields(`
	alias bg bind break builtin caller cd command compgen complete compopt continue declare dirs disown
	echo enable eval exec exit export false fc fg getopts hash help history jobs kill let local logout
	mapfile popd printf pushd pwd read readarray readonly return set shift shopt source suspend test time times
	trap true type typeset ulimit umask unalias unset wait
`)

func missingTool(reports []store.VerificationToolReport, name string) *precheckFailure {
	if len(reports) == 0 || !literalTool.MatchString(name) || slices.Contains(shellBuiltins, name) {
		return nil
	}
	var evidence []string
	for _, report := range reports {
		if report.Executables != nil {
			if slices.Contains(report.Executables, name) {
				return nil
			}
		} else if !slices.ContainsFunc(report.Items, func(item store.CheckItem) bool {
			// Older reports only establish absence when they explicitly name the missing tool.
			return !item.OK && strings.Contains(item.Detail, "这台机器上没有 "+name+" 命令")
		}) {
			return nil
		}
		evidence = append(evidence, fmt.Sprintf("%s（%s）", report.Space, time.UnixMilli(report.At).Format("01-02 15:04")))
	}
	return &precheckFailure{ExitCode: 127, Output: "sh: 1: " + name + ": not found",
		Reason: fmt.Sprintf("命令要用 %s，但验收空间上找不到这个命令。依据：%s 上报的工具检查", name, strings.Join(evidence, "、"))}
}

// shellKeywords start constructs whose control flow the precheck does not follow.
var shellKeywords = []string{"if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "function", "{", "}"}

// writers create or change the paths they name, so those paths need not exist beforehand.
var writers = []string{"mkdir", "touch", "tee", "cp", "mv", "ln", "rm", "git", "install", "rsync", "tar", "unzip", "curl", "wget"}

// precheckCommand returns why command certainly fails as written, or nil. files lists the files this task declares it will create.
func precheckCommand(env precheckEnv, command string, files []string) *precheckFailure {
	if strings.TrimSpace(command) == "" {
		return nil
	}
	segs := splitCommand(command)
	lastList := 0
	// A fallback can handle failures anywhere in the preceding AND/OR list.
	for i, s := range segs {
		if s.op == "||" || slices.Contains(shellKeywords, programOf(s.text)) {
			return nil
		}
		if s.op == ";" || s.op == "\n" || s.op == "&" {
			lastList = i
		}
	}
	cwd, known := "", true // the directory the next segment runs in, relative to the repository root
	toolLookupKnown := !strings.Contains(command, "PATH") && !strings.Contains(command, "#") && !strings.Contains(command, "()")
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
		name := programOf(text)
		program := name
		if strings.Contains(name, "/") {
			program = path.Base(name)
		}
		if certain && i >= lastList && toolLookupKnown {
			if f := missingTool(env.tools, name); f != nil {
				f.Command = command
				return f
			}
		}
		if certain && i >= lastList && known {
			if f := precheckSegment(env, text, program, cwd, created, files); f != nil {
				f.Command = command
				return f
			}
		}
		switch {
		case program == "." || program == "source" || program == "eval":
			toolLookupKnown = false
			known = false
		case program == "alias":
			toolLookupKnown = false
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

func precheckSegment(env precheckEnv, text, program, cwd string, created, files []string) *precheckFailure {
	if program == "" || env.repo == nil || slices.Contains(writers, program) || strings.Contains(text, " #") {
		return nil
	}
	for _, p := range store.CheckCommandPaths(outputRedirect.ReplaceAllString(text, " ")) {
		rel := path.Clean(path.Join(cwd, p))
		if strings.HasPrefix(rel, "../") || rel == ".." || store.RepositoryPathExists(env.repo.Paths, rel) || under(rel, created) || store.RepositoryPathExists(files, rel) {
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

var leadingCommandWord = regexp.MustCompile(`^(?:'[^']*'|"[^"]*"|\\[^\n]|[^\s'";&|<>()\\])+`)
var shellAssignment = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*=`)

// programOf is the command a segment starts, skipping variable assignments and `!`.
func programOf(text string) string {
	text = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(text), "("))
	for text != "" {
		w := leadingCommandWord.FindString(text)
		if w == "" {
			return ""
		}
		text = strings.TrimSpace(text[len(w):])
		if w == "!" || shellAssignment.MatchString(w) {
			continue
		}
		w = strings.Trim(w, `"'`)
		if strings.ContainsAny(w, "$`") {
			return ""
		}
		return w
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
		fmt.Fprintf(&b, "\n- 「%s」的检查 %s：%s\n  检查内容：%s", f.Task, f.Check, f.Reason, f.Command)
		if f.ExitCode != 0 {
			fmt.Fprintf(&b, "\n  退出码：%d\n  错误输出：%s", f.ExitCode, f.Output)
		}
	}
	b.WriteString("\n（预检没有真的执行命令，退出码和错误输出是按 sh 在验收环境里的行为推算的。）" +
		"\n修正仓库路径、在验收空间补装缺少的工具，或换成可独立运行的检查后重新建。任务会创建检查所需文件时，把具体文件填进该任务的 creates，交稿后会照常执行检查。预检误判时可在 precheck_ok 写明依据。")
	return b.String()
}
