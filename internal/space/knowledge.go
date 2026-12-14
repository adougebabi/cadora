package space

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/knowledge"
	"cadora/internal/store"
)

// syncKnowledge reads the knowledge files on a project's target branch and sends them to the control plane
// (only when the commit differs from what it holds). It runs in the background from hello.
func (n *Node) syncKnowledge(parent context.Context, w store.KnowledgeWant) {
	n.mu.Lock()
	if n.syncing == nil {
		n.syncing = map[string]bool{}
	}
	if n.syncing[w.ProjectID] {
		n.mu.Unlock()
		return
	}
	n.syncing[w.ProjectID] = true
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		delete(n.syncing, w.ProjectID)
		n.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(parent, 2*time.Minute)
	defer cancel()
	sha, files, recipe, err := n.readKnowledge(ctx, w.Repo, w.Target)
	if err != nil {
		n.Log.Printf("knowledge %s: %v", w.ProjectID, err)
		return
	}
	// The verification recipe goes along every time, changed or not: PM reads it to write checks that can run.
	body := map[string]any{"sha": sha, "recipe": recipe}
	if sha == w.Have {
		body["unchanged"] = true
	} else {
		body["files"] = files
	}
	if _, err := n.call(ctx, "POST", "/projects/"+w.ProjectID+"/knowledge", body, nil); err != nil {
		n.Log.Printf("knowledge %s: %v", w.ProjectID, err)
	}
}

// readKnowledge reads the knowledge files and the verification recipe ("" when there is none) at the tip of
// the target branch.
func (n *Node) readKnowledge(ctx context.Context, repo, target string) (sha string, files map[string]string, recipe string, err error) {
	cache, err := n.cache(ctx, repo, nil)
	if err != nil {
		return "", nil, "", err
	}
	ref := "origin/" + target
	sha, err = git(ctx, cache, "rev-parse", ref)
	if err != nil {
		return "", nil, "", fmt.Errorf("目标分支 %s 不存在", target)
	}
	sha = strings.TrimSpace(sha)
	list, _ := git(ctx, cache, "ls-tree", "-r", "--name-only", ref, "--", knowledge.Dir)
	files = map[string]string{}
	for _, p := range strings.Split(list, "\n") {
		p = strings.TrimSpace(p)
		if p == "" || !knowledge.IsKnowledgePath(p) || len(files) >= 300 {
			continue
		}
		body, err := git(ctx, cache, "show", ref+":"+p)
		if err == nil && len(body) <= 64<<10 {
			files[p] = body
		}
	}
	if body, err := git(ctx, cache, "show", ref+":"+flow.RecipePath); err == nil && len(body) <= 64<<10 {
		recipe = body
	}
	return sha, files, recipe, nil
}

// writeKnowledge commits the approved knowledge files on the task branch (started from the latest origin/dev).
func (n *Node) writeKnowledge(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	if len(spec.Writes) == 0 {
		return failed("没有要写入的内容")
	}
	rep.activity("准备工作区")
	work, base, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	rep.activity("写入知识")
	var names []string
	for p, content := range spec.Writes {
		if !knowledge.IsKnowledgePath(p) {
			return failed("%s 不是知识文件", p)
		}
		full := filepath.Join(work, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			return failed("%v", err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			return failed("%v", err)
		}
		names = append(names, strings.TrimPrefix(p, knowledge.Dir+"/"))
		rep.log("写入 " + p)
	}
	if dirty, _ := git(ctx, work, "status", "--porcelain"); strings.TrimSpace(dirty) == "" {
		return failed("内容和仓库里已有的一样，没有可提交的改动")
	}
	msg := fmt.Sprintf("%s: 写入知识 %s", spec.TaskID, strings.Join(names, ", "))
	if _, err := git(ctx, work, "add", "-A"); err != nil {
		return failed("git add: %v", err)
	}
	if _, err := git(ctx, work, "commit", "-q", "-m", msg); err != nil {
		return failed("git commit: %v", err)
	}
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	rep.activity("推送分支")
	if _, err := git(ctx, work, "push", "-q", "--force", "origin", "HEAD:refs/heads/"+spec.Repo.Branch); err != nil {
		return failed("推送失败：%v", err)
	}
	return store.RunResult{Outcome: "succeeded", Summary: "写入了 " + strings.Join(names, "、"), Commits: 1, FilesChanged: len(names), BaseSHA: base, HeadSHA: head, Pushed: true}
}
