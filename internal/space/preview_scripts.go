package space

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"cadora/internal/store"
)

// A code-mode design runs the target branch's recipe in the task branch's checkout. When the target gained a
// start script after the task branched off, that checkout does not have it, and the preview could only exit
// early after the bot has done its work. So the files the recipe names are looked up before the bot starts.

// shellWords matches shell words (adjacent quoted fragments included) and operators, without running anything.
var shellWords = regexp.MustCompile(`(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\;&|<>()])+|&&|\|\||>>|[;&|<>()\n]`)

// toleratesMissing are programs whose arguments may name files that are not there.
var toleratesMissing = []string{"echo", "printf", "rm", "mkdir", "touch", "tee", "git", "trap", "export", "command", "which"}

// commandFiles lists the repository files a shell command names, relative to the repository root, following
// its cd's. Anything not certain to be needed is left out: variables, paths the command tests for itself,
// output files, and commands with a || fallback.
func commandFiles(command string) []string {
	var files, optional []string
	parseCommandFiles(command, "", &files, &optional)
	files = slices.DeleteFunc(files, func(f string) bool { return slices.Contains(optional, f) })
	slices.Sort(files)
	return slices.Compact(files)
}

func parseCommandFiles(command, cwd string, files, optional *[]string) {
	known := true // cwd is known
	type dir struct {
		cwd   string
		known bool
	}
	var stack []dir
	var seg []string
	skipWord, comment, redirect := false, false, false
	list := len(*files) // where the current AND/OR list starts in files
	fallback := false   // after ||: runs only when something failed
	finish := func() {
		words := seg
		seg = nil
		for len(words) > 0 && (assignment.MatchString(words[0]) || slices.Contains([]string{"!", "{", "if", "then", "else", "elif", "while", "until", "do", "exec", "env", "nohup", "time"}, words[0])) {
			words = words[1:]
		}
		if len(words) == 0 {
			return
		}
		program := unquote(words[0])
		if program == "cd" {
			target := ""
			if len(words) == 2 {
				target = unquote(words[1])
			}
			if rel, ok := repoPath(target, cwd); ok && known {
				cwd = rel
			} else {
				known = false
			}
			return
		}
		if !known || fallback {
			return
		}
		into := files
		switch {
		case program == "test" || program == "[" || program == "[[":
			into = optional
		case slices.Contains(toleratesMissing, program):
			return
		}
		shell := slices.Contains([]string{"sh", "bash", "dash", "zsh"}, path.Base(program))
		for i, w := range words {
			if shell && i > 0 && inlineOption.MatchString(words[i-1]) {
				parseCommandFiles(unquote(w), cwd, into, optional)
				return
			}
			w = unquote(w)
			if strings.HasPrefix(w, "-") {
				_, w, _ = strings.Cut(w, "=") // --config=web/vite.config.ts
			}
			if rel, ok := repoPath(w, cwd); ok && rel != "." {
				*into = append(*into, rel)
			}
		}
	}
	for _, w := range shellWords.FindAllString(command, -1) {
		if comment && w != "\n" {
			continue
		}
		comment = false
		if w == "&" && redirect { // 2>&1
			continue
		}
		redirect = w == ">" || w == ">>"
		switch w {
		case "(":
			finish()
			stack = append(stack, dir{cwd, known})
		case ")":
			finish()
			if n := len(stack); n > 0 {
				cwd, known, stack = stack[n-1].cwd, stack[n-1].known, stack[:n-1]
			}
		case "&&", "||", ";", "|", "&", "\n":
			finish()
			skipWord = false
			switch w {
			case "||": // handles a failure anywhere before it in the list
				*files, fallback = (*files)[:min(list, len(*files))], true
			case ";", "&", "\n":
				list, fallback = len(*files), false
			}
		case ">", ">>":
			skipWord = true
		case "<":
		default:
			if strings.HasPrefix(w, "#") {
				comment = true
			} else if !skipWord {
				seg = append(seg, w)
			}
			skipWord = false
		}
	}
	finish()
}

var (
	assignment   = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*=`)
	inlineOption = regexp.MustCompile(`^-[a-z]*c$`) // sh -c, bash -lc
)

func unquote(w string) string { return strings.NewReplacer(`"`, "", `'`, "", `\`, "").Replace(w) }

// repoPath resolves a word against cwd, the shell's directory relative to the repository root.
func repoPath(w, cwd string) (string, bool) {
	for _, pwd := range []string{"$PWD/", "${PWD}/"} {
		w = strings.TrimPrefix(w, pwd)
	}
	if w == "" || path.IsAbs(w) || strings.HasPrefix(w, "~") || strings.ContainsAny(w, "$`*?{}\n") {
		return "", false
	}
	rel := path.Join(cwd, w)
	return rel, rel != ".." && !strings.HasPrefix(rel, "../")
}

// missingPreviewFiles returns why the preview cannot start in work, or "": files the recipe's setup and preview
// service name that the target branch has and the task's checkout does not. A file the target lacks too is not
// a difference between the branches; starting the preview reports it.
func missingPreviewFiles(ctx context.Context, work string, repo store.RepoSpec, setup []string, sv Service) (string, error) {
	var named []string
	for _, cmd := range append(slices.Clone(setup), sv.Start) {
		for _, f := range commandFiles(cmd) {
			if _, err := os.Lstat(filepath.Join(work, f)); os.IsNotExist(err) && !slices.Contains(named, f) {
				named = append(named, f)
			}
		}
	}
	if len(named) == 0 {
		return "", nil
	}
	head, err := git(ctx, work, "rev-parse", "--verify", "refs/remotes/origin/"+repo.Target+"^{commit}")
	if err != nil {
		return "", err
	}
	head = strings.TrimSpace(head)
	list, err := git(ctx, work, "ls-tree", "-rz", "--name-only", "--full-tree", head)
	if err != nil {
		return "", err
	}
	tracked := strings.Split(list, "\x00")
	missing := slices.DeleteFunc(named, func(f string) bool { return !slices.Contains(tracked, f) })
	if len(missing) == 0 {
		return "", nil
	}
	names := strings.Join(missing[:min(len(missing), 3)], "、")
	if len(missing) > 3 {
		names += fmt.Sprintf(" 等 %d 个文件", len(missing))
	}
	commit := head[:min(len(head), 8)]
	fix := fmt.Sprintf("请把 %s 的提交 %s 合入任务分支后重试", repo.Target, commit)
	if _, err := git(ctx, work, "merge-base", "--is-ancestor", head, "HEAD"); err == nil {
		// Already merged: the task branch itself removed the file, so merging again would not bring it back.
		fix = fmt.Sprintf("任务分支已包含 %s 的最新提交，但删掉了它，请从提交 %s 恢复后重试", repo.Target, commit)
	}
	return fmt.Sprintf("预览缺少启动文件：%s 分支的验收配方要用 %s，任务分支 %s 里没有。%s，已有的设计提交会保留。",
		repo.Target, names, repo.Branch, fix), nil
}

// undeliveredCommits counts the task branch's own commits that no recorded design version has yet, such as the
// commits of a run whose preview failed to start.
func undeliveredCommits(ctx context.Context, work string, spec store.RunSpec) int {
	args := []string{"rev-list", "--no-merges", "HEAD", "--not", "refs/remotes/origin/" + spec.Repo.Target}
	if hasRef(ctx, work, "refs/remotes/origin/dev") { // where task branches start
		args = append(args, "refs/remotes/origin/dev")
	}
	if spec.DeliveredSHA != "" {
		args = append(args, spec.DeliveredSHA)
	}
	return countLines(gitOr(ctx, work, args...))
}

var (
	errorLine = regexp.MustCompile(`(?i)(\w*(error|exception)\b|err!|not found|no such file|can(no|')t\b|could not|unable to|failed|fatal|panic:|denied|refused|in use|missing|找不到|不存在|失败|错误)`)
	// noiseLine: lines that match errorLine without saying what went wrong.
	noiseLine = regexp.MustCompile(`(?i)(\b(0|no) (errors?|failed)\b|^\s*(at|throw|raise|File)\s|ELIFECYCLE)`)
)

// usefulError picks the first line of output that says what went wrong, else the last line there is.
func usefulError(output string) string {
	for _, l := range strings.Split(output, "\n") {
		if isErrorLine(l) {
			return clipLine(l)
		}
	}
	return clipLine(lastLine(output))
}

func isErrorLine(l string) bool { return errorLine.MatchString(l) && !noiseLine.MatchString(l) }

var ansiCodes = regexp.MustCompile("\x1b\\[[0-9;]*[A-Za-z]")

func clipLine(l string) string {
	r := []rune(strings.TrimSpace(ansiCodes.ReplaceAllString(l, "")))
	if len(r) > 500 {
		return string(r[:500]) + "…"
	}
	return string(r)
}
