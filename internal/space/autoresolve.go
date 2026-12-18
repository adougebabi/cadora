package space

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// Merge conflicts the space settles without an agent (the merge queue's first tier). Most conflicts
// between tasks running side by side are mechanical: both added a line to the same list, both touched a
// lockfile or go.sum, or the same conflict was resolved before. Only what is certain to be right — or is
// checked afterwards — is resolved here; everything else is left for a bot.
//
//   - rerere: a resolution recorded earlier in this repository cache is replayed (rerere.enabled on the
//     cache, see Node.cache); git applies it during the merge itself.
//   - go.sum: a set of lines, so the union of both sides is correct.
//   - pnpm-lock.yaml / package-lock.json: regenerated from the merged package.json when the tool is here.
//   - insertions (allowUnion only): a conflict where the common ancestor had nothing and both sides
//     added lines keeps both, the target's first. This can be wrong (two definitions of the same thing),
//     so it is only allowed when checks run before the result lands.

// regenLockfiles are regenerated rather than merged: tool, arguments.
var regenLockfiles = map[string][]string{
	"pnpm-lock.yaml":    {"pnpm", "install", "--lockfile-only", "--ignore-scripts"},
	"package-lock.json": {"npm", "install", "--package-lock-only", "--ignore-scripts"},
}

// autoResolve settles what it can of a merge in progress in work and stages it. It returns the files that
// still conflict and the ones it resolved.
func autoResolve(ctx context.Context, work string, allowUnion bool, rep *reporter) (left, resolved []string) {
	files := unmerged(ctx, work)
	var locks []string
	for _, f := range files {
		base := filepath.Base(f)
		switch {
		case regenLockfiles[base] != nil:
			locks = append(locks, f) // after the rest: they depend on the merged package.json
		case base == "go.sum":
			if resolveUnionLines(ctx, work, f) {
				resolved = append(resolved, f)
			} else {
				left = append(left, f)
			}
		case allowUnion && resolveInsertions(ctx, work, f):
			resolved = append(resolved, f)
		default:
			left = append(left, f)
		}
	}
	for _, f := range locks {
		if !slices.Contains(left, filepath.Join(filepath.Dir(f), "package.json")) && regenerateLockfile(ctx, work, f, rep) {
			resolved = append(resolved, f)
		} else {
			left = append(left, f)
		}
	}
	if len(resolved) > 0 && rep != nil {
		rep.log("自动解决的冲突：" + strings.Join(resolved, "、"))
	}
	return left, resolved
}

// unmerged lists the files of the merge in progress that still have conflicts.
func unmerged(ctx context.Context, work string) []string {
	return strings.Fields(gitOr(ctx, work, "diff", "--name-only", "--diff-filter=U"))
}

// stage reads one side of a conflicted file: 1 the common ancestor, 2 ours (the branch being merged
// into), 3 theirs. ok is false when that side does not have the file (added or deleted on one side).
func stage(ctx context.Context, work string, n int, file string) (string, bool) {
	out, err := git(ctx, work, "show", ":"+string(rune('0'+n))+":"+file)
	return out, err == nil
}

func writeAndStage(ctx context.Context, work, file, content string) bool {
	p := filepath.Join(work, file)
	mode := os.FileMode(0o644)
	if fi, err := os.Stat(p); err == nil {
		mode = fi.Mode().Perm()
	}
	if err := os.WriteFile(p, []byte(content), mode); err != nil {
		return false
	}
	_, err := git(ctx, work, "add", "--", file)
	return err == nil
}

// resolveUnionLines keeps every line of both sides, sorted (go.sum).
func resolveUnionLines(ctx context.Context, work, file string) bool {
	ours, ok1 := stage(ctx, work, 2, file)
	theirs, ok2 := stage(ctx, work, 3, file)
	if !ok1 || !ok2 {
		return false
	}
	seen := map[string]bool{}
	var lines []string
	for _, l := range strings.Split(ours+"\n"+theirs, "\n") {
		if l = strings.TrimRight(l, "\r"); l != "" && !seen[l] {
			seen[l] = true
			lines = append(lines, l)
		}
	}
	slices.Sort(lines)
	return writeAndStage(ctx, work, file, strings.Join(lines, "\n")+"\n")
}

// regenerateLockfile rebuilds a lockfile from the merged manifest with the package manager.
func regenerateLockfile(ctx context.Context, work, file string, rep *reporter) bool {
	args := regenLockfiles[filepath.Base(file)]
	if _, err := exec.LookPath(args[0]); err != nil {
		return false
	}
	// A valid starting point (the target's version): the tool keeps what still matches.
	if ours, ok := stage(ctx, work, 2, file); !ok || os.WriteFile(filepath.Join(work, file), []byte(ours), 0o644) != nil {
		return false
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(cctx, args[0], args[1:]...)
	cmd.Dir = filepath.Join(work, filepath.Dir(file))
	cmd.Env = append(dependencyEnviron(ctx), "CI=1")
	if out, err := cmd.CombinedOutput(); err != nil {
		if rep != nil {
			rep.log("重新生成 " + file + " 失败：" + lastLine(string(out)))
		}
		return false
	}
	_, err := git(ctx, work, "add", "--", file)
	return err == nil
}

// resolveInsertions resolves a file whose every conflict is "both sides added lines where the ancestor
// had none": both additions stay, the target's (ours) first.
func resolveInsertions(ctx context.Context, work, file string) bool {
	base, ok1 := stage(ctx, work, 1, file)
	ours, ok2 := stage(ctx, work, 2, file)
	theirs, ok3 := stage(ctx, work, 3, file)
	if !ok1 || !ok2 || !ok3 || binary(base) || binary(ours) || binary(theirs) {
		return false
	}
	parent := ""
	if work != "" {
		parent = filepath.Dir(work)
	}
	dir, err := os.MkdirTemp(parent, "cadora-merge-")
	if err != nil {
		return false
	}
	defer os.RemoveAll(dir)
	paths := map[string]string{"ours": ours, "base": base, "theirs": theirs}
	for name, content := range paths {
		if os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600) != nil {
			return false
		}
	}
	// Exit status is the number of conflicts; the output carries diff3 markers.
	cmd := exec.CommandContext(ctx, "git", "merge-file", "-p", "--diff3", "-L", "ours", "-L", "base", "-L", "theirs",
		filepath.Join(dir, "ours"), filepath.Join(dir, "base"), filepath.Join(dir, "theirs"))
	out, err := cmd.Output()
	if err != nil {
		if _, isExit := err.(*exec.ExitError); !isExit {
			return false
		}
	}
	merged, ok := unionInsertions(string(out))
	if !ok {
		return false
	}
	return writeAndStage(ctx, work, file, merged)
}

// unionInsertions rewrites diff3 output (labels ours / base / theirs) whose conflicts all have an empty
// ancestor section into ours followed by theirs. ok is false if any conflict changed existing lines.
func unionInsertions(diff3 string) (string, bool) {
	var b strings.Builder
	const (
		outside = iota
		inOurs
		inBase
		inTheirs
	)
	state := outside
	var ours, theirs []string
	baseLines := 0
	lines := strings.SplitAfter(diff3, "\n")
	for _, l := range lines {
		bare := strings.TrimRight(l, "\r\n")
		switch {
		case state == outside && bare == "<<<<<<< ours":
			state, ours, theirs, baseLines = inOurs, nil, nil, 0
		case state == inOurs && bare == "||||||| base":
			state = inBase
		case state == inBase && bare == "=======":
			state = inTheirs
		case state == inTheirs && bare == ">>>>>>> theirs":
			if baseLines > 0 {
				return "", false
			}
			for i, x := range ours {
				if i == len(ours)-1 && len(theirs) > 0 && !strings.HasSuffix(x, "\n") {
					x += "\n" // the last line of a file without a final newline: keep the two lines apart
				}
				b.WriteString(x)
			}
			for _, x := range theirs {
				b.WriteString(x)
			}
			state = outside
		case state == inOurs:
			ours = append(ours, l)
		case state == inBase:
			baseLines++
		case state == inTheirs:
			theirs = append(theirs, l)
		default:
			b.WriteString(l)
		}
	}
	if state != outside {
		return "", false
	}
	s := b.String()
	return s, !strings.Contains(s, "<<<<<<< ") && !strings.Contains(s, ">>>>>>> ")
}

func binary(s string) bool { return bytes.IndexByte([]byte(s), 0) >= 0 }
