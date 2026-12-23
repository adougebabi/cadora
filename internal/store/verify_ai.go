package store

import (
	"fmt"
	"slices"
	"strings"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/model"
)

// AI verification: a verify bot whose engine is an agent (Claude Code, Codex, …) — not the "script"
// engine — also judges the acceptance criteria that no command or request covers. The space runs the
// engine read-only on the task branch, with the recipe's services up, after the checks. The engine writes
// verdict.json; each criterion comes back pass, fail (back to dev with the reason) or unverified.

// VerifyAIMinutes is the least time a verify run gets when the verify bot judges criteria with an engine:
// setup, services, checks, and the engine looking at the change and the running app.
const VerifyAIMinutes = 45

// aiVerifier reports whether a verify bot's engine can judge criteria (an agent CLI engine).
// The script engine only runs commands; the API engine's settings are per instance and not passed to
// verify runs.
func aiVerifier(engineKey string) bool {
	return engineKey != "" && engineKey != "script" && !isAPIKey(engineKey)
}

// uncheckedCriteria are the criteria none of the task's checks covers.
func uncheckedCriteria(criteria []model.Criterion, checks []model.Check) []model.Criterion {
	var out []model.Criterion
	for _, c := range criteria {
		covered := false
		for _, ck := range checks {
			if slices.Contains(ck.Criteria, c.ID) {
				covered = true
				break
			}
		}
		if !covered {
			out = append(out, c)
		}
	}
	return out
}

// VerdictFile is the file the AI verify bot writes into its output directory.
const VerdictFile = "verdict.json"

// renderVerifyBrief is the AI verify bot's instructions: the task, the criteria to judge, and the verdict
// it must write. {{out}} is the run's output directory (OutPlaceholder); $BASE_URL is the recipe's first
// service when the recipe starts one.
func renderVerifyBrief(taskID, title, brief, target, branch string, criteria []model.Criterion) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 验收任务 %s：%s\n\n", taskID, title)
	b.WriteString("你是验收 bot。开发 bot 已经在分支 " + branch + " 上完成了这个任务，脚本检查也跑过了。")
	b.WriteString("你的工作是逐条判断下面这些**没有脚本检查覆盖**的验收标准是否真的做到了，并留下证据。你不写代码，不修 bug。\n\n")
	if s := strings.TrimSpace(brief); s != "" {
		if r := []rune(s); len(r) > 3000 {
			s = string(r[:3000]) + "…"
		}
		b.WriteString("## 任务说明（给开发 bot 的原文）\n" + s + "\n\n")
	}
	b.WriteString("## 要你判断的验收标准\n")
	for _, c := range criteria {
		fmt.Fprintf(&b, "- %s：%s\n", c.ID, c.Text)
	}
	fmt.Fprintf(&b, `
## 怎么验
- 当前目录是任务分支的代码。先看改动：git diff origin/%[1]s...HEAD（加 --stat 看范围）。
- 验收配方里的服务已经跑起来了：BASE_URL 是第一个服务的地址，每个服务还有自己的 BASE_URL_<服务名大写>（比如 BASE_URL_API）。先 env | grep BASE_URL 看有哪些。环境变量为空就是没有服务，只能读代码。服务怎么起的、登录用的测试账号，写在目标分支的验收配方里：git show origin/%[1]s:%[4]s
- 能从外部验证的就从外部验证：
  - 接口：curl "$BASE_URL_API/..."（或对应服务的地址），把请求和关键返回存成证据；
  - 浏览器：只用空间自带的 Chromium，脚本里写 const browser = await require('%[2]s/browser.cjs')()（参数同 chromium.launch，Playwright 对象用 require('%[2]s/browser.cjs').playwright()）。不要指定 executablePath 或 channel，不要用系统 Chrome、其他运行目录里的 Playwright，也不要自己安装浏览器。browser.cjs 报错就把错误原文写进 reason，标为 unverified。
  - 界面：在 %[2]s/ 下写 Playwright 脚本。按验收配方和应用路由使用实际数据中的 ID，保留 URL 的 hash。打开页面并操作到指定状态，等待能证明该场景已就绪的目标 DOM 可见，再判断标准并截图到 %[2]s/evidence/。
  - 就绪条件要按宽度判断：验收配方里写的就绪元素在某个宽度本来就不存在时（比如只在桌面显示的侧栏），改用页面主体内容判断就绪，不要因此把标准判成 unverified。
  - 导航前监听 Playwright 的 response 和 requestfailed 事件，记录加载失败的资源完整 URL、HTTP 状态码（没有 HTTP 响应时记录网络错误）。如果导航文档返回 200 但入口 JS 返回 404，或等待超时仍无法确认场景已就绪，将受影响的视觉标准标为 unverified，并在 reason 和证据里写明页面、失败资源及状态码或未出现的就绪元素。
- 只读代码就能确认的（比如纯重构、文案、配置），可以靠读代码判断，但在 reason 里写清楚依据（文件和行）。
- 不要改仓库里的文件，不要提交，不要停止或重启服务。临时文件只写在 %[2]s/ 下。

## 判断标准
- pass：你看到了直接证据，证明这条标准做到了。
- fail：你看到了证据，证明没做到或做错了。reason 写清楚现象和复现步骤，开发 bot 会照着修。
- unverified：拿不到足够证据下结论（服务没起来、要登录、要真实数据等）。不要猜，宁可 unverified。
- fail 和 unverified 都要写 cause，说清是谁的事：
  - "mock"：页面上缺验收要的场景或数据（找不到元素、mock 里没有对应的任务卡/列表/长文本等），要开发 bot 在 mock 里造出来；
  - "env"：浏览器起不来、服务挂了、你自己的脚本跑不起来，和这次改动无关；
  - 留空：场景和数据都在，是这次改动做错了或没做到。
- 你觉得这个任务的验收标准和检查漏掉了重要的用例或场景（比如只测了一行、没测空数据和超长文本），写进 gaps，一条一句话；不影响这次的结论，PM 会决定要不要补。

## 交付
最后写 %[2]s/%[3]s（UTF-8，严格 JSON）：
{
  "criteria": [
    {"id": "C1", "status": "pass | fail | unverified", "reason": "一两句话：看到了什么，依据是什么", "evidence": ["evidence/request.txt"], "cause": "mock | env | 留空"}
  ],
  "gaps": ["可选：漏掉的用例或场景，一条一句话"]
}
每条要你判断的标准都要有一项。evidence 是 %[2]s/ 下的相对路径，用于请求记录等。
`, target, OutPlaceholder, VerdictFile, flow.RecipePath)
	return b.String()
}

// verifyRulesMarker is where the verify brief takes the project rules (knowledgeSection), before how to judge.
const verifyRulesMarker = "## 判断标准"

// verifyRulesNote says how the rules count in a verdict, which only has the task's criteria.
const verifyRulesNote = "上面的规则也算验收的一部分：改动违反了其中一条（只看和这次改动有关的），就把最相关的那条验收标准判 fail，reason 里写规则编号（rule/…）和违反的位置。\n\n"

// Keep the visual context even when every criterion is covered. The space checks the diff before invoking the engine.
// A kept criterion is proved by its regression test (run before and after the change), so the AI does not
// judge it again; a guard criterion is, since its test is only run after the change.
// recheck (recheck.go): only the criteria that did not pass last round are judged.
func aiVerifySpec(sp *RunSpec, title, brief string, criteria []model.Criterion, custom func(string) (engine.CustomDef, bool), recheck ...bool) {
	todo := uncheckedCriteria(criteria, sp.Checks)
	todo = slices.DeleteFunc(todo, func(c model.Criterion) bool { return c.Keep && !c.Guard })
	if len(recheck) > 0 && recheck[0] {
		kept := reusedAIPasses(criteria)
		todo = slices.DeleteFunc(todo, func(c model.Criterion) bool {
			return slices.ContainsFunc(kept, func(k model.Criterion) bool { return k.ID == c.ID })
		})
	}
	if !aiVerifier(sp.Engine.Key) {
		return
	}
	sp.Criteria = todo
	for _, c := range criteria {
		sp.VisualContext += c.ID + " " + c.Text + "\n"
	}
	sp.Engine.ReadOnly = true
	sp.Engine.MaxMinutes = max(sp.Engine.MaxMinutes, VerifyAIMinutes)
	sp.Brief = renderVerifyBrief(sp.TaskID, title, brief, sp.Repo.Target, sp.Repo.Branch, todo)
	if !engine.Builtin(sp.Engine.Key) {
		if d, ok := custom(sp.Engine.Key); ok {
			sp.Engine.Custom = &d
		}
	}
}
