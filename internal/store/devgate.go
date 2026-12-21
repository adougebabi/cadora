package store

import (
	"fmt"
	"strings"
)

// DevGate is the check a dev run must pass before its task may go to verify or merge (spec
// cadora/dev-output-gate): the task branch is on the origin at the worktree's HEAD, it has at least one commit
// of its own over the target, and nothing is left uncommitted. The space runs it, tries one automatic
// commit-and-push (never forced) when it fails, and runs it again; this is the second result.
type DevGate struct {
	Passed         bool   `json:"passed"`
	Branch         string `json:"branch"`
	Target         string `json:"target"`
	BranchOnRemote bool   `json:"branchOnRemote"`
	RemoteSHA      string `json:"remoteSha,omitempty"`
	HeadSHA        string `json:"headSha,omitempty"`
	// Unpushed: the origin has the branch, but not the worktree's latest commit.
	Unpushed   bool `json:"unpushed,omitempty"`
	NewCommits int  `json:"newCommits"`
	Dirty      int  `json:"dirty"` // uncommitted paths left in the worktree
	// Remedied: the automatic commit-and-push was tried; First holds what failed before it.
	Remedied    bool     `json:"remedied,omitempty"`
	First       []string `json:"first,omitempty"`
	PushError   string   `json:"pushError,omitempty"`
	RemoteError string   `json:"remoteError,omitempty"`
	Reasons     []string `json:"reasons,omitempty"`
}

// Evaluate fills Passed and Reasons from the observed facts.
func (g *DevGate) Evaluate() {
	g.Reasons = nil
	switch {
	case !g.BranchOnRemote && g.RemoteError != "":
		g.Reasons = append(g.Reasons, fmt.Sprintf("查不到远端的任务分支 %s（%s）", g.Branch, g.RemoteError))
	case !g.BranchOnRemote:
		g.Reasons = append(g.Reasons, fmt.Sprintf("任务分支 %s 在远端不存在", g.Branch))
	case g.Unpushed:
		g.Reasons = append(g.Reasons, fmt.Sprintf("最新提交 %s 没推到远端（远端是 %s）", shortSHA(g.HeadSHA), shortSHA(g.RemoteSHA)))
	}
	if g.NewCommits == 0 {
		g.Reasons = append(g.Reasons, fmt.Sprintf("相对 %s 没有新 commit", g.Target))
	}
	if g.Dirty > 0 {
		g.Reasons = append(g.Reasons, fmt.Sprintf("工作区还有 %d 处未提交的改动，需要先提交", g.Dirty))
	}
	g.Passed = len(g.Reasons) == 0
}

// Reason is the failed items in one line.
func (g DevGate) Reason() string { return strings.Join(g.Reasons, "；") }

// Conclusion is the run-record line: what was checked, what the automatic push did, what is left.
func (g DevGate) Conclusion() string {
	var b strings.Builder
	if g.Passed {
		fmt.Fprintf(&b, "%s 已在远端（%s），相对 %s 有 %d 个新 commit，工作区干净", g.Branch, shortSHA(g.RemoteSHA), g.Target, g.NewCommits)
	} else {
		b.WriteString(g.Reason())
	}
	if g.Remedied {
		b.WriteString("。自动补提交并推送过一次")
		if len(g.First) > 0 {
			b.WriteString("（之前：" + strings.Join(g.First, "；") + "）")
		}
	}
	if g.PushError != "" {
		b.WriteString("。推送被拒：" + g.PushError)
	}
	return b.String()
}

// Short is the one cause the dev bot names in the group: the push error first, else the first failed item.
func (g DevGate) Short() string {
	switch {
	case g.PushError != "":
		return "推送被拒了"
	case !g.BranchOnRemote && g.NewCommits == 0 && g.Dirty == 0:
		return "这一轮没有任何改动，分支也没推上去"
	case len(g.Reasons) > 0:
		return g.Reasons[0]
	}
	return "完成前检查没通过"
}
