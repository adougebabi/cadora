package space

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/brand"
	"cadora/internal/knowledge"
	"cadora/internal/onboard"
	"cadora/internal/store"
)

// SkeletonCheckKey is the access-check item that reports the .cadora skeleton. It is advisory: when it fails
// the project is still set up, the item only says why the skeleton is not there.
const SkeletonCheckKey = "skeleton"

// skeletonMarker is the subject of the commit that creates the skeleton. Once it is in the target branch's
// history the skeleton is never created again, even if people later delete some of it on purpose.
const skeletonMarker = brand.Name + ": 初始化 " + knowledge.Dir + " 骨架"

// SkeletonDirection is the direction file the skeleton starts with: headings and placeholders only, for the
// people on the project to fill in (knowledge.Direction.Unfilled reports it as not filled yet).
const SkeletonDirection = `# 项目方向

<!-- 接入时创建的骨架，按项目实际情况填写。条目编号（G1、F1、N1……）供任务引用，括号里的占位文字要换成真实内容。 -->

## 目标

- G1 （项目要达成的结果）

## 近期重点

- F1 （接下来要做的事）

## 不做

- N1 （明确不做的事）
`

// skeletonEntry is one part of the skeleton: the path that counts as "already there" and the file that
// creates it when it is not.
type skeletonEntry struct {
	present string // a file at this path, or anything below it, means the user already has it
	file    string
	content string
}

var skeletonEntries = []skeletonEntry{
	{knowledge.DirectionFile, knowledge.DirectionFile, SkeletonDirection},
	{knowledge.RulesDir, knowledge.RulesDir + "/.gitkeep", ""},
	{knowledge.SpecsDir, knowledge.SpecsDir + "/.gitkeep", ""},
	{knowledge.DecisionsDir, knowledge.DecisionsDir + "/.gitkeep", ""},
}

// initSkeleton creates the missing parts of the .cadora skeleton on the target branch in one commit pushed
// straight to it (a plain push, so it only ever fast-forwards: nothing the branch already has is changed).
// It runs at most once per repository: when the target's history has the skeleton commit it does nothing.
// cache is the project's bare clone, freshly fetched; the result is an advisory check item.
func initSkeleton(ctx context.Context, cache, target string) store.CheckItem {
	item := store.CheckItem{Key: SkeletonCheckKey, Advisory: true}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	ref := "refs/remotes/origin/" + target
	head, err := git(ctx, cache, "rev-parse", "--verify", ref+"^{commit}")
	if err != nil {
		item.Detail = "读取 " + target + " 分支失败，没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(head, err)
		return item
	}
	head = strings.TrimSpace(head)
	if out, _ := git(ctx, cache, "log", "-1", "--format=%H", "--fixed-strings", "--grep="+skeletonMarker, head); strings.TrimSpace(out) != "" {
		item.OK, item.Detail = true, "已初始化过"
		return item
	}
	list, err := git(ctx, cache, "ls-tree", "-r", "-z", "--name-only", head, "--", knowledge.Dir)
	if err != nil {
		item.Detail = "读取 " + target + " 分支的文件失败，没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(list, err)
		return item
	}
	paths := strings.Split(strings.TrimSuffix(list, "\x00"), "\x00")
	have := func(p string) bool {
		for _, q := range paths {
			if q == p || strings.HasPrefix(q, p+"/") || strings.HasPrefix(p, q+"/") {
				return true
			}
		}
		return false
	}
	var todo []skeletonEntry
	for _, e := range skeletonEntries {
		if !have(e.present) {
			todo = append(todo, e)
		}
	}
	if len(todo) == 0 {
		item.OK, item.Detail = true, "仓库里已有 "+knowledge.Dir
		return item
	}

	// Build the commit in a private index so the bare cache and its other worktrees are not touched.
	tmp, err := os.MkdirTemp("", "cadora-skeleton-")
	if err != nil {
		item.Detail = "没有创建 " + knowledge.Dir + " 骨架：" + err.Error()
		return item
	}
	defer os.RemoveAll(tmp)
	env := []string{"GIT_INDEX_FILE=" + filepath.Join(tmp, "index")}
	if out, err := gitWith(ctx, cache, env, "", "read-tree", head); err != nil {
		item.Detail = "没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(out, err)
		return item
	}
	var names []string
	for _, e := range todo {
		blob, err := gitWith(ctx, cache, nil, e.content, "hash-object", "-w", "--stdin")
		if err == nil {
			blob, err = gitWith(ctx, cache, env, "", "update-index", "--add", "--cacheinfo", "100644,"+strings.TrimSpace(blob)+","+e.file)
		}
		if err != nil {
			item.Detail = "没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(blob, err)
			return item
		}
		names = append(names, strings.TrimPrefix(e.present, knowledge.Dir+"/"))
	}
	tree, err := gitWith(ctx, cache, env, "", "write-tree")
	if err != nil {
		item.Detail = "没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(tree, err)
		return item
	}
	msg := skeletonMarker + "\n\n补上：" + strings.Join(names, "、") + "。" + knowledge.DirectionFile + " 是待填写的骨架。"
	commit, err := gitWith(ctx, cache, nil, "", "-c", "user.name="+brand.Name+" bot", "-c", "user.email="+brand.Binary+"-bot@localhost",
		"commit-tree", strings.TrimSpace(tree), "-p", head, "-m", msg)
	if err != nil {
		item.Detail = "没有创建 " + knowledge.Dir + " 骨架：" + onboard.LastLines(commit, err)
		return item
	}
	commit = strings.TrimSpace(commit)
	// No --force: if the branch moved since the fetch the push is rejected and nothing is overwritten.
	out, err := gitBatch(ctx, cache, "push", "-q", "origin", commit+":refs/heads/"+target)
	if err != nil {
		item.Detail = skeletonPushFailure(target, out) + "\n" + onboard.LastLines(out, err)
		return item
	}
	git(ctx, cache, "update-ref", ref, commit, head)
	item.OK, item.Detail = true, "已在 "+target+" 上创建 "+strings.Join(names, "、")
	return item
}

// skeletonPushFailure says in one line why pushing the skeleton was refused.
func skeletonPushFailure(target, out string) string {
	low := strings.ToLower(out)
	switch {
	case strings.Contains(low, "non-fast-forward") || strings.Contains(low, "fetch first") || strings.Contains(low, "stale info") || strings.Contains(low, "[rejected]"):
		return target + " 分支刚有新提交（git 冲突），没写入 " + knowledge.Dir + " 骨架，下次检查会再试"
	case strings.Contains(low, "protected") || strings.Contains(low, "permission") || strings.Contains(low, "denied") || strings.Contains(low, "403") || strings.Contains(low, "hook declined") || strings.Contains(low, "pre-receive"):
		return "没有直接推送到 " + target + " 的权限（可能是分支保护），没创建 " + knowledge.Dir + " 骨架；可以手动在仓库里建 " + knowledge.DirectionFile
	}
	return "推送到 " + target + " 失败，没创建 " + knowledge.Dir + " 骨架"
}

// gitWith runs git in dir with extra environment and, when input is not empty, standard input.
func gitWith(ctx context.Context, dir string, env []string, input string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = append(append(os.Environ(), "GIT_TERMINAL_PROMPT=0"), env...)
	if input != "" {
		cmd.Stdin = strings.NewReader(input)
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return string(out), fmt.Errorf("git %s: %v", args[0], err)
	}
	return string(out), nil
}
