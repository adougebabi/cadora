package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Mock is a rule-based stand-in for a chat model. It speaks the same protocol — including tool calls — so
// the PM's whole loop (context, tools, progress, replies) runs without an API key. It is deliberately
// simple: a question gets list_tasks and a status answer; "不要/别/必须…" records a constraint; anything
// else becomes one task with acceptance criteria derived from the wording.
type Mock struct{}

func (Mock) Name() string { return "Mock（未配置模型）" }

var (
	bugRe        = regexp.MustCompile(`不显示|不对|错|失败|报错|崩|卡|没反应|不能|无法|bug`)
	uiChangeRe   = regexp.MustCompile(`页面|界面|按钮|弹窗|样式|布局|入口|收藏夹|列表页|设置页|首页|tab|Tab|UI|ui|交互`)
	questionRe   = regexp.MustCompile(`[？?]|进度|怎么样|状态|还有多少|做到哪`)
	constraintRe = regexp.MustCompile(`^(不要|别|必须|一律|以后都|千万)`)
)

func (Mock) Chat(_ context.Context, req Request) (Response, error) {
	var user string
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			user = strings.TrimSpace(req.Messages[i].Content)
			break
		}
	}
	// What has this turn done so far? (tool results after the last user message)
	var done []string
	var lastResult string
	for i := len(req.Messages) - 1; i >= 0 && req.Messages[i].Role != "user"; i-- {
		if req.Messages[i].Role == "tool" {
			done = append(done, req.Messages[i].Name)
			if lastResult == "" {
				lastResult = req.Messages[i].Content
			}
		}
	}
	has := func(n string) bool {
		for _, d := range done {
			if d == n {
				return true
			}
		}
		return false
	}
	call := func(name string, args any) Response {
		raw, _ := json.Marshal(args)
		return Response{Message: Message{Role: "assistant", ToolCalls: []ToolCall{{ID: fmt.Sprintf("call_%s_%d", name, len(done)), Type: "function", Function: FunctionCall{Name: name, Arguments: string(raw)}}}}}
	}
	say := func(text string) Response { return Response{Message: Message{Role: "assistant", Content: text}} }

	switch {
	case user == "":
		return say("我在。说说你想做什么，或者问问进度。"), nil
	case constraintRe.MatchString(user):
		if !has("record_constraint") {
			return call("record_constraint", map[string]string{"text": user}), nil
		}
		if !has("propose_knowledge") {
			// A lasting constraint becomes a correction rule in the repository, once he approves it.
			title := user
			if utf8.RuneCountInString(title) > 30 {
				title = string([]rune(title)[:30]) + "…"
			}
			return call("propose_knowledge", map[string]string{
				"path":    fmt.Sprintf("rules/r-%08x.md", fnv32(user)),
				"content": "# " + title + "\n\n他在对话里说：「" + user + "」。开发和设计都要遵守。",
				"reason":  "你说以后都要遵守，写成规则后每次派工都会带上",
			}), nil
		}
		return say("记下了：「" + user + "」。我也提议把它写成项目规则，在收件箱里批准后提交到仓库，以后每次派工都会带上。"), nil
	case questionRe.MatchString(user):
		if !has("list_tasks") {
			return call("list_tasks", map[string]any{}), nil
		}
		return say(statusFrom(lastResult)), nil
	default:
		if !has("list_tasks") {
			return call("list_tasks", map[string]any{}), nil
		}
		if !has("create_tasks") {
			title := user
			if utf8.RuneCountInString(title) > 24 {
				title = string([]rune(title)[:24]) + "…"
			}
			return call("create_tasks", map[string]any{"tasks": []map[string]any{{
				"title":    title,
				"brief":    "你在 PM 对话里说：「" + user + "」。先复现或确认现状，再动手。",
				"criteria": criteriaFor(user),
				"design":   uiChangeRe.MatchString(user) && !bugRe.MatchString(user),
			}}}), nil
		}
		return say(createdFrom(lastResult)), nil
	}
}

func criteriaFor(text string) []string {
	if bugRe.MatchString(text) {
		return []string{
			fmt.Sprintf("当按你描述的方式操作时，应不再出现「%s」的问题", text),
			"当屏幕宽度为 375px 时，相关页面布局应保持正常",
		}
	}
	return []string{fmt.Sprintf("当用户使用这个功能时，应实现「%s」所描述的内容", text)}
}

func statusFrom(listJSON string) string {
	var tasks []struct {
		ID, Title, State string
	}
	json.Unmarshal([]byte(listJSON), &tasks)
	if len(tasks) == 0 {
		return "现在没有进行中的任务。"
	}
	counts := map[string]int{}
	for _, t := range tasks {
		counts[t.State]++
	}
	return fmt.Sprintf("一共 %d 个任务：开发中 %d，验收中 %d，等你合并 %d，停在原地 %d。详细看项目组的看板。",
		len(tasks), counts["developing"]+counts["ready"], counts["verifying"], counts["awaiting_merge"], counts["parked"])
}

func createdFrom(resultJSON string) string {
	var res struct {
		Created []struct {
			ID, Title, Bot, Design string
			Criteria               int
		}
		Error string
	}
	json.Unmarshal([]byte(resultJSON), &res)
	if res.Error != "" || len(res.Created) == 0 {
		return "没能建任务：" + res.Error
	}
	c := res.Created[0]
	if c.Design != "" {
		return fmt.Sprintf("这个有界面改动，先出原型：%s 交给设计 bot，你在手机上确认原型后，%s「%s」再交给 %s 开发。验收标准写了 %d 条（标了「自动生成」，你可以改）。", c.Design, c.ID, c.Title, c.Bot, c.Criteria)
	}
	return fmt.Sprintf("好的，建了 %s「%s」，验收标准写了 %d 条（标了「自动生成」，你可以改），已派给 %s。进度在项目组里看。", c.ID, c.Title, c.Criteria, c.Bot)
}

func fnv32(s string) uint32 {
	h := uint32(2166136261)
	for i := 0; i < len(s); i++ {
		h ^= uint32(s[i])
		h *= 16777619
	}
	return h
}
