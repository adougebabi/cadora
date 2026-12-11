package pm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"cadora/internal/knowledge"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// DraftMarker starts the request PM gets when it is asked to draft a project description.
const DraftMarker = provider.DraftMarker

// DraftReason is shown in the inbox next to the proposal.
const DraftReason = "写到 " + knowledge.DirectionFile + "：技术栈、目录结构、常用命令。接入检查发现仓库里没有项目说明。"

const draftPrompt = `你是这个项目的 PM bot。接入检查发现仓库里既没有 CLAUDE.md，也没有 ` + knowledge.DirectionFile + `，开发 bot 每次接任务都得自己翻目录、猜技术栈。

请根据下面给出的仓库概况，起草一份项目说明，然后调用一次 propose_knowledge 提交，path 必须是 direction.md。

要求：
1. 第一行是「# <项目名> 项目说明」。
2. 用这几个二级标题：## 技术栈、## 目录结构、## 常用命令；看不出来、需要他确认的写在 ## 待确认 下。
3. 只写从文件里看得出来的事实，不编造；命令照 package.json 的 scripts、Makefile 等原样写。
4. 简短，用中文，列表为主，整份不超过 60 行。
5. 提案要他批准才写入仓库，不要说「已经写好了」。`

// draftTool is the only tool PM gets while drafting: the same propose_knowledge as in chat.
const draftTool = "propose_knowledge"

// DraftDoc asks PM to draft the project description from what the access check saw. The draft goes through
// propose_knowledge, so it waits in the inbox and is written to the repository only once approved.
func (a *Agent) DraftDoc(ctx context.Context, projectID string) (*store.Proposal, error) {
	a.mu.Lock()
	if a.drafting == nil {
		a.drafting = map[string]bool{}
	}
	if a.drafting[projectID] {
		a.mu.Unlock()
		return nil, &store.Error{Status: 409, Code: "BUSY", Message: "PM 正在起草，稍等一下"}
	}
	a.drafting[projectID] = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		delete(a.drafting, projectID)
		a.mu.Unlock()
	}()

	p, err := a.Store.Project(projectID)
	if err != nil {
		return nil, err
	}
	facts, err := a.Store.RepoFacts(projectID)
	if err != nil {
		return nil, err
	}
	switch {
	case facts == nil || facts.Error != "":
		return nil, &store.Error{Status: 409, Code: "NOT_CHECKED", Message: "接入检查还没看过仓库，先重新检查"}
	case facts.Empty:
		return nil, &store.Error{Status: 409, Code: "EMPTY", Message: "仓库里还没有代码，PM 没东西可读"}
	case !facts.Missing():
		return nil, &store.Error{Status: 409, Code: "EXISTS", Message: "仓库里已经有项目说明了"}
	}

	pmBot := a.pmBot(projectID)
	a.setPM(pmBot, "working", "起草项目说明")
	defer a.setPM(pmBot, "idle", "")

	tools := toolset(a.Store, projectID, "")
	var defs []provider.Tool
	for _, d := range tools.defs() {
		if d.Function.Name == draftTool {
			defs = append(defs, d)
		}
	}
	msgs := []provider.Message{
		{Role: "system", Content: draftPrompt},
		{Role: "user", Content: draftRequest(p.Name, p.Repo, p.TargetBranch, facts)},
	}
	for i := 0; i < 3; i++ {
		res, err := a.Provider.Chat(ctx, provider.Request{Messages: msgs, Tools: defs})
		if err != nil {
			return nil, &store.Error{Status: 502, Code: "MODEL", Message: "PM 没起草出来：" + draftFailure(err) + "。仓库和收件箱都没有改动，重试一次即可。"}
		}
		if res.Usage.PromptTokens+res.Usage.CompletionTokens > 0 {
			a.Store.RecordPMUsage(projectID, int64(res.Usage.PromptTokens), int64(res.Usage.CompletionTokens), provider.Cost(a.Provider, res.Usage))
		}
		m := res.Message
		if len(m.ToolCalls) == 0 {
			msgs = append(msgs, provider.Message{Role: "assistant", Content: m.Content},
				provider.Message{Role: "user", Content: "请调用 propose_knowledge 提交草稿，path 用 direction.md。"})
			continue
		}
		msgs = append(msgs, provider.Message{Role: "assistant", Content: m.Content, ToolCalls: m.ToolCalls})
		var made *store.Proposal
		for _, tc := range m.ToolCalls {
			out := a.draftCall(tools, tc, &made)
			msgs = append(msgs, provider.Message{Role: "tool", ToolCallID: tc.ID, Name: tc.Function.Name, Content: out})
		}
		if made != nil {
			a.Store.LogProgress(projectID, "PM 起草了项目说明，等你批准："+made.ID)
			return made, nil
		}
	}
	return nil, &store.Error{Status: 502, Code: "NO_DRAFT", Message: "PM 没起草出来：模型没有给出草稿。仓库和收件箱都没有改动，重试一次即可。"}
}

// draftCall runs one tool call of a drafting turn: only propose_knowledge on the direction file.
func (a *Agent) draftCall(tools *tools, tc provider.ToolCall, made **store.Proposal) string {
	if tc.Function.Name != draftTool {
		return jsonText(map[string]string{"error": "起草时只能用 propose_knowledge"})
	}
	var in map[string]any
	if err := json.Unmarshal([]byte(tc.Function.Arguments), &in); err != nil {
		return jsonText(map[string]string{"error": "参数不是 JSON"})
	}
	if path, _ := in["path"].(string); store.KnowledgePath(path) != knowledge.DirectionFile {
		return jsonText(map[string]string{"error": "path 必须是 direction.md"})
	}
	in["reason"] = DraftReason
	args, _ := json.Marshal(in)
	out, _ := tools.run(draftTool, string(args))
	var res struct{ ID string }
	json.Unmarshal([]byte(out), &res)
	if res.ID != "" {
		if props, err := a.Store.Proposals("open"); err == nil {
			for i := range props {
				if props[i].ID == res.ID {
					*made = &props[i]
				}
			}
		}
	}
	return out
}

func draftFailure(err error) string {
	var he *provider.HTTPError
	switch {
	case errors.As(err, &he) && he.Status == 429:
		return "模型被限流或额度用完了"
	case errors.As(err, &he) && (he.Status == 401 || he.Status == 403):
		return "模型拒绝了请求，检查设置里的模型来源"
	case errors.Is(err, context.DeadlineExceeded):
		return "模型请求超时"
	}
	return "没连上模型（" + truncate(err.Error(), 80) + "）"
}

// draftRequest lays out what the access check saw for PM.
func draftRequest(name, repo, target string, f *store.RepoFacts) string {
	var b strings.Builder
	b.WriteString(DraftMarker + "\n## 仓库概况\n")
	fmt.Fprintf(&b, "- 名称：%s\n- 仓库：%s（%s 分支）\n", name, repo, target)
	if f.Node {
		pm := f.PackageManager
		if f.Lockfile != "" {
			pm += "（有 " + f.Lockfile + "）"
		}
		fmt.Fprintf(&b, "- 包管理器：%s\n", pm)
	}
	var top []string
	for _, e := range f.Tree {
		if !strings.Contains(strings.TrimSuffix(e, "/"), "/") {
			top = append(top, e)
		}
	}
	fmt.Fprintf(&b, "- 顶层：%s\n", strings.Join(top, " "))
	b.WriteString("\n## 目录（两层）\n")
	for _, e := range f.Tree {
		b.WriteString(e + "\n")
	}
	names := make([]string, 0, len(f.Files))
	for k := range f.Files {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		fmt.Fprintf(&b, "\n## 文件 %s\n```\n%s\n```\n", k, strings.TrimRight(f.Files[k], "\n"))
	}
	return b.String()
}
