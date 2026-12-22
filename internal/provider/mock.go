package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/model"
)

// Mock is a rule-based stand-in for a chat model. It speaks the same protocol — including tool calls — so
// the PM's whole loop (context, tools, progress, replies) runs without an API key. It is deliberately
// simple: a question gets a status answer, daily reports can be scheduled or stopped, and other
// requests become tasks with acceptance criteria derived from the wording.
type Mock struct {
	// Delay is the pause between streamed pieces of a reply (Request.OnDelta), so the app shows a reply being
	// written the way a real model does. Zero streams without pausing.
	Delay time.Duration
}

func (Mock) Name() string { return "Mock（未配置模型）" }

// AcceptsImages: the mock takes messages with images so the whole flow can be tried without a key; it reads
// only their text.
func (Mock) AcceptsImages() bool { return true }

var (
	bugRe          = regexp.MustCompile(`不显示|不对|错|失败|报错|崩|卡|没反应|不能|无法|bug`)
	uiChangeRe     = regexp.MustCompile(`页面|界面|按钮|弹窗|样式|布局|入口|收藏夹|列表页|设置页|首页|tab|Tab|UI|ui|交互`)
	questionRe     = regexp.MustCompile(`[？?]|进度|怎么样|状态|还有多少|做到哪`)
	investigateRe  = regexp.MustCompile(`分析|排查|调查|查一下|查查|看看(现在)?(是)?什么情况|怎么回事`)
	rememberRe     = regexp.MustCompile(`^(记住|记一下|记下)[：:，,\s]*`)
	constraintRe   = regexp.MustCompile(`^(不要|别|必须|一律|以后都|千万)`)
	dailyReportRe  = regexp.MustCompile(`每天.*汇报`)
	dailyTimeRe    = regexp.MustCompile(`每天\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2}|半)?`)
	stopReportRe   = regexp.MustCompile(`把\s*(.+?)\s*(?:停了|停掉|停用)[。！!\s]*$`)
	taskIDRe       = regexp.MustCompile(`(?i)\b(T-\d+)\b`)
	moveRe         = regexp.MustCompile(`提前|置顶|优先|先做|最前|排前|调到|移到|放最前|放前面|排第`)
	positionRe     = regexp.MustCompile(`第\s*(\d+)\s*位?`)
	highPriorityRe = regexp.MustCompile(`(?i)高优先级|紧急|加急|马上|立刻|priority\s*=\s*high`)
	confirmDraftRe = regexp.MustCompile(`按这个建|就按这个|可以，建吧|就这样建`)
	reviseDraftRe  = regexp.MustCompile(`我再改改`)
	lowPriorityRe  = regexp.MustCompile(`(?i)低优先级|不急|不紧急|有空再做|priority\s*=\s*low`)
)

func (m Mock) Chat(ctx context.Context, req Request) (Response, error) {
	res, err := m.answer(req)
	if err != nil || req.OnDelta == nil || len(res.Message.ToolCalls) > 0 {
		return res, err
	}
	// Stream the reply a few characters at a time.
	rs := []rune(res.Message.Content)
	for i := 0; i < len(rs); {
		n := min(len(rs)-i, 2+int(fnv32(string(rs[:i]))%5))
		req.OnDelta(string(rs[i : i+n]))
		i += n
		if m.Delay > 0 && i < len(rs) {
			select {
			case <-ctx.Done():
				return Response{}, ctx.Err()
			case <-time.After(m.Delay):
			}
		}
	}
	return res, nil
}

func (Mock) answer(req Request) (Response, error) {
	var user string
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			user = strings.TrimSpace(req.Messages[i].Content)
			// The note PM adds for attached images is not part of what the person asked for.
			if j := strings.Index(user, "\n［图片"); j >= 0 {
				user = strings.TrimSpace(user[:j])
			}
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
	case strings.HasPrefix(user, ReportMarker):
		// The first line after the marker already states the outcome in plain words.
		line, _, _ := strings.Cut(strings.TrimPrefix(user, ReportMarker), "\n")
		return say(strings.TrimSpace(line)), nil
	case strings.HasPrefix(user, DraftMarker):
		if has("propose_knowledge") {
			return say("草稿放进收件箱了，等你批准。"), nil
		}
		return call("propose_knowledge", map[string]string{"path": "direction.md", "content": mockDraft(user), "reason": "接入检查发现仓库里没有项目说明"}), nil
	case investigateRe.MatchString(user):
		if has("start_investigation") {
			return say("已经派人去查了，结论出来会直接发到这里。"), nil
		}
		return call("start_investigation", map[string]any{"question": user}), nil
	case rememberRe.MatchString(user):
		if has("remember") {
			return say("记下了。"), nil
		}
		return call("remember", map[string]any{"text": strings.TrimSpace(rememberRe.ReplaceAllString(user, ""))}), nil
	case user == "":
		return say("我在。说说你想做什么，或者问问进度。"), nil
	case dailyReportRe.MatchString(user) && !constraintRe.MatchString(user):
		if has("create_automation") {
			return say(mockAutomationReply(lastResult, true)), nil
		}
		hour, minute := 18, 0
		if m := dailyTimeRe.FindStringSubmatch(user); m != nil {
			hour, _ = strconv.Atoi(m[1])
			if m[2] == "半" {
				minute = 30
			} else {
				minute, _ = strconv.Atoi(m[2])
			}
		}
		return call("create_automation", map[string]any{
			"name": "每日汇报", "prompt": user,
			"schedule": model.AutomationSchedule{Kind: "daily", At: fmt.Sprintf("%02d:%02d", hour, minute)},
		}), nil
	case stopReportRe.MatchString(user) && !taskIDRe.MatchString(user) && !constraintRe.MatchString(user):
		if has("update_automation") {
			return say(mockAutomationReply(lastResult, false)), nil
		}
		if !has("list_automations") {
			return call("list_automations", map[string]any{}), nil
		}
		name := strings.Trim(stopReportRe.FindStringSubmatch(user)[1], " 「」《》")
		if id := mockAutomationID(lastResult, name); id != "" {
			return call("update_automation", map[string]any{"id": id, "enabled": false}), nil
		}
		return say("没找到唯一对应的自动化。你可以告诉我它在自动化页上的名称。"), nil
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
				"content": "---\nroles: [design, dev]\ndomain: web/copy\nassert: " + strconv.Quote("改动遵守他的原话：「"+user+"」") + "\njudgment: 原话不是可测量的指标，由验收对照改动判断\n---\n# " + title + "\n\n他在对话里说：「" + user + "」。开发和设计都要遵守。",
				"reason":  "你说以后都要遵守，写成规则后每次派工都会带上",
			}), nil
		}
		return say("记下了：「" + user + "」。我也提议把它写成项目规则，在收件箱里批准后提交到仓库，以后每次派工都会带上。"), nil
	case taskIDRe.MatchString(user) && moveRe.MatchString(user):
		id := strings.ToUpper(taskIDRe.FindStringSubmatch(user)[1])
		pos := 1
		if m := positionRe.FindStringSubmatch(user); len(m) == 2 {
			if n, err := strconv.Atoi(m[1]); err == nil && n >= 1 {
				pos = n
			}
		}
		if !has("move_task") {
			return call("move_task", map[string]any{"id": id, "position": pos}), nil
		}
		return say(movedFrom(id, pos, lastResult)), nil
	case reviseDraftRe.MatchString(user):
		return say("好，你说说哪里要改，我按你的意见重出一版。"), nil
	case confirmDraftRe.MatchString(user):
		if !has("confirm_draft") {
			return call("confirm_draft", map[string]any{}), nil
		}
		return say(createdFrom(lastResult)), nil
	case questionRe.MatchString(user):
		if !has("list_tasks") {
			return call("list_tasks", map[string]any{}), nil
		}
		return say(statusFrom(lastResult)), nil
	default:
		if !has("list_tasks") {
			return call("list_tasks", map[string]any{}), nil
		}
		if has("propose_tasks") {
			return say("草案发给你了，看一眼，没问题就点「按这个建」。"), nil
		}
		if !has("create_tasks") {
			title := user
			if utf8.RuneCountInString(title) > 24 {
				title = string([]rune(title)[:24]) + "…"
			}
			design, why := uiChangeRe.MatchString(user) && !bugRe.MatchString(user), "不涉及新页面或新交互，不用先出设计"
			switch {
			case design:
				why = "有界面改动，先出原型确认交互再开发"
			case bugRe.MatchString(user):
				why = "是修问题，按现有界面改，不用先出设计"
			}
			task := map[string]any{
				"title":         title,
				"brief":         "你在 PM 对话里说：「" + user + "」。先复现或确认现状，再动手。",
				"criteria":      criteriaFor(user),
				"design":        design,
				"design_reason": why,
			}
			if p := priorityFor(user); p != "" {
				task["priority"] = p
			}
			if bugRe.MatchString(user) {
				task["labels"] = []string{"bug"}
			} else if !design {
				task["no_design_reason"] = why // judged to have no interface change (PM's design gate)
			}
			if design {
				// A design first is a bigger change: show a draft and build once the person agrees.
				return call("propose_tasks", map[string]any{"tasks": []map[string]any{task},
					"summary": "这个有界面改动，我打算先让设计 bot 出原型，你确认后再开发。"}), nil
			}
			return call("create_tasks", map[string]any{"tasks": []map[string]any{task}}), nil
		}
		return say(createdFrom(lastResult)), nil
	}
}

func mockAutomationID(result, name string) string {
	var items []struct {
		ID, Name, Kind string
	}
	if json.Unmarshal([]byte(result), &items) != nil {
		return ""
	}
	var exact, alias string
	for _, item := range items {
		if item.Kind == "system" {
			continue
		}
		if item.Name == name || item.ID == name {
			if exact != "" {
				return ""
			}
			exact = item.ID
		}
		if (name == "日报" || name == "每日汇报") && item.Name == "每日进度汇报" {
			alias = item.ID
		}
	}
	if exact != "" {
		return exact
	}
	return alias
}

func mockAutomationReply(result string, created bool) string {
	var out struct {
		Name, ScheduleText, URL, Error string
		NextRunAt                      *int64
	}
	if json.Unmarshal([]byte(result), &out) != nil || (out.Name == "" && out.Error == "") {
		return "这次没拿到自动化的操作结果。"
	}
	if out.Error != "" {
		return out.Error
	}
	if !created {
		return "我停用了《" + out.Name + "》。"
	}
	next := "已停用"
	if out.NextRunAt != nil {
		next = "下次运行是北京时间 " + time.UnixMilli(*out.NextRunAt).In(model.Beijing).Format("01-02 15:04")
	}
	return fmt.Sprintf("我建了《%s》，%s，%s。你可以在[自动化页](%s)停用，也可以让我改。", out.Name, out.ScheduleText, next, out.URL)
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
		ID, Title, State, QueueWait, Waiting string
	}
	json.Unmarshal([]byte(listJSON), &tasks)
	if len(tasks) == 0 {
		return "现在没有进行中的任务。"
	}
	var issues []string
	counts := map[string]int{}
	for _, t := range tasks {
		if t.QueueWait == "dependency_error" {
			issues = append(issues, t.ID+" "+t.Waiting)
			continue
		}
		counts[t.State]++
	}
	var parts []string
	if n := counts["developing"] + counts["ready"]; n > 0 {
		parts = append(parts, fmt.Sprintf("%d 个在开发或排队", n))
	}
	if n := counts["verifying"]; n > 0 {
		parts = append(parts, fmt.Sprintf("%d 个在验收", n))
	}
	if n := counts["awaiting_merge"]; n > 0 {
		parts = append(parts, fmt.Sprintf("%d 个等你合并", n))
	}
	if n := counts["parked"]; n > 0 {
		parts = append(parts, fmt.Sprintf("%d 个停在原地", n))
	}
	if len(issues) > 0 {
		parts = append(parts, fmt.Sprintf("%d 个依赖异常", len(issues)))
		return "我查到" + strings.Join(parts, "、") + "。请修正以下上游编号。\n" + strings.Join(issues, "\n")
	}
	if len(parts) == 0 {
		return fmt.Sprintf("现在手头有 %d 个任务在推进，详细可以在看板里看。", len(tasks))
	}
	return fmt.Sprintf("现在手头有 %d 个任务，其中%s，详细可以在看板里看。", len(tasks), strings.Join(parts, "、"))
}

func priorityFor(text string) string {
	switch {
	case highPriorityRe.MatchString(text):
		return "high"
	case lowPriorityRe.MatchString(text):
		return "low"
	default:
		return ""
	}
}

func movedFrom(id string, wantPos int, resultJSON string) string {
	var res struct {
		Queue    []string `json:"queue"`
		Position int      `json:"position"`
		Error    string   `json:"error"`
	}
	json.Unmarshal([]byte(resultJSON), &res)
	if res.Error != "" {
		return "没能调整顺序：" + res.Error
	}
	pos := res.Position
	if pos == 0 {
		pos = wantPos
	}
	return fmt.Sprintf("我把 %s 调到队列第 %d 位了，现在按 %s 的顺序跑。", id, pos, strings.Join(res.Queue, " → "))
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
	return fmt.Sprintf("我建好 %s「%s」了，已经派给 %s（验收标准写了 %d 条，标了「自动生成」，随时可以改）。", c.ID, c.Title, c.Bot, c.Criteria)
}

func fnv32(s string) uint32 {
	h := uint32(2166136261)
	for i := 0; i < len(s); i++ {
		h ^= uint32(s[i])
		h *= 16777619
	}
	return h
}

// ReportMarker starts the system note PM gets when a task it created has an outcome to report (the mock
// repeats the outcome line).
const ReportMarker = "【回报】"

// DraftMarker starts PM's request to draft a project description (the mock answers it with a draft).
const DraftMarker = "【起草项目说明】"

// mockDraft writes a plain project description from the repository overview PM is given: name, package
// manager, top-level entries and the files it quotes.
func mockDraft(req string) string {
	field := func(key string) string {
		for _, l := range strings.Split(req, "\n") {
			if v, ok := strings.CutPrefix(l, "- "+key+"："); ok {
				return strings.TrimSpace(v)
			}
		}
		return ""
	}
	file := func(name string) string {
		_, rest, ok := strings.Cut(req, "## 文件 "+name+"\n```\n")
		if !ok {
			return ""
		}
		body, _, _ := strings.Cut(rest, "\n```")
		return body
	}
	name := field("名称")
	pm, _, _ := strings.Cut(field("包管理器"), "（")
	var stack, cmds []string
	if pkg := file("package.json"); pkg != "" {
		var v struct {
			Scripts         map[string]string `json:"scripts"`
			Dependencies    map[string]string `json:"dependencies"`
			DevDependencies map[string]string `json:"devDependencies"`
		}
		json.Unmarshal([]byte(pkg), &v)
		line := "Node.js，包管理：" + pm
		for _, d := range []string{"react", "vue", "svelte", "next", "express", "vite", "typescript"} {
			if v.Dependencies[d] != "" || v.DevDependencies[d] != "" {
				line += "，" + d
			}
		}
		stack = append(stack, line)
		install := pm + " install"
		if pm == "npm" && strings.Contains(field("包管理器"), "package-lock.json") {
			install = "npm ci"
		}
		cmds = append(cmds, "安装依赖：`"+install+"`")
		keys := make([]string, 0, len(v.Scripts))
		for k := range v.Scripts {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			cmds = append(cmds, fmt.Sprintf("`%s run %s`：%s", pm, k, v.Scripts[k]))
		}
	}
	if mod := file("go.mod"); mod != "" {
		ver := ""
		for _, l := range strings.Split(mod, "\n") {
			if v, ok := strings.CutPrefix(l, "go "); ok {
				ver = " " + strings.TrimSpace(v)
			}
		}
		stack = append(stack, "Go"+ver)
		cmds = append(cmds, "构建：`go build ./...`", "测试：`go test ./...`")
	}
	if file("Makefile") != "" {
		cmds = append(cmds, "Makefile 里有常用目标，用 `make <目标>`")
	}
	if len(stack) == 0 {
		stack = append(stack, "从文件里看不出来，需要你补充")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# %s 项目说明\n\n## 技术栈\n", name)
	for _, l := range stack {
		b.WriteString("- " + l + "\n")
	}
	b.WriteString("\n## 目录结构\n")
	for _, e := range strings.Fields(field("顶层")) {
		if strings.HasSuffix(e, "/") && !strings.HasPrefix(e, ".") {
			b.WriteString("- `" + e + "`\n")
		}
	}
	if len(cmds) > 0 {
		b.WriteString("\n## 常用命令\n")
		for _, c := range cmds {
			b.WriteString("- " + c + "\n")
		}
	}
	b.WriteString("\n## 待确认\n- 各目录具体放什么，需要你补充\n")
	return b.String()
}
