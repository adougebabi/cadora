package pm

import (
	"encoding/json"
	"regexp"
	"strings"
)

// Said vs did (2026-12-23: PM wrote "已经打回开发 bot" and "C1 的检查打回让开发改脚本", while the only call it
// made was task_action retry, which queued another verification; T-724 ran 14 verifications and no
// development). Before a turn's answer goes out, the actions it reports as done are checked against the
// tool calls that succeeded in the turn. A claim with no matching call gets the model one more round: do
// it now, or say what really happened.

// claimKind is one kind of action PM reports and the tool calls that do it.
type claimKind struct {
	name  string
	words *regexp.Regexp
	// strong words claim the action on their own; other matches need a sign that it happened (已, 了, 我把).
	strong *regexp.Regexp
	by     []string // tool, or tool:action for task_action
	tools  string   // what to call, for the nudge
}

var claimKinds = []claimKind{
	{name: "提 issue", words: regexp.MustCompile(`提(了|交)?[^，。]{0,20}(issue|问题)|issue[^，。]{0,10}(已|了)`), strong: regexp.MustCompile(`提了|提交|已经提|已提`), by: []string{"report_cadora_issue"}, tools: "report_cadora_issue"},
	{name: "打回", words: regexp.MustCompile(`打回|交回|退回`),
		strong: regexp.MustCompile(`打回(给|让)|交回(给|开发)|退回(给|开发)|打回开发`),
		by:     []string{"send_back", "task_action:back_to_dev"}, tools: "task_action back_to_dev（交回开发）或 send_back（他同意的打回）"},
	{name: "改派", words: regexp.MustCompile(`改派|换给|转给`), by: []string{"reassign_task"}, tools: "reassign_task"},
	{name: "重新排队", words: regexp.MustCompile(`重新排|重排|重跑|再跑一次|再验一次|重新验收`),
		by: []string{"task_action:retry", "task_action:resume", "task_action:back_to_dev", "update_task_criteria"}, tools: "task_action retry"},
	{name: "取消", words: regexp.MustCompile(`取消`), by: []string{"task_action:cancel"}, tools: "task_action cancel"},
	{name: "建任务", words: regexp.MustCompile(`(新建|建了|建好|已建|创建|开了|排了)[^，。]{0,24}任务|派了?[^，。]{0,6}调查`),
		by: []string{"create_tasks", "confirm_draft", "start_investigation", "start_discussion", "request_plan"}, tools: "create_tasks"},
}

// notDone marks a clause that talks about an action without reporting it as done: a question, a proposal, a
// plan, a negation.
var notDone = regexp.MustCompile(`没|不|别|未|要不要|是否|建议|可以|吗|？|\?|如果|等你|打算|准备|会|需要|应该|想`)

var doneSign = regexp.MustCompile(`已|了|我把|我先把|我直接`)

var clauseSplit = regexp.MustCompile(`[，,。！!；;\n—]+`)

// unbackedClaim is an action the reply reports as done with no successful tool call behind it.
type unbackedClaim struct {
	clause string
	tools  string
}

// unbackedClaims checks a reply against the calls that succeeded this turn (tool names, and tool:action for
// task_action).
func unbackedClaims(reply string, done map[string]bool) []unbackedClaim {
	var out []unbackedClaim
	seen := map[string]bool{}
	for _, clause := range clauseSplit.Split(reply, -1) {
		clause = strings.TrimSpace(clause)
		if clause == "" || notDone.MatchString(clause) {
			continue
		}
		for _, k := range claimKinds {
			if seen[k.name] || !k.words.MatchString(clause) {
				continue
			}
			if !doneSign.MatchString(clause) && (k.strong == nil || !k.strong.MatchString(clause)) {
				continue
			}
			backed := false
			for _, b := range k.by {
				if done[b] {
					backed = true
				}
			}
			if !backed {
				seen[k.name] = true
				out = append(out, unbackedClaim{clause: clause, tools: k.tools})
			}
		}
	}
	return out
}

// doneKey is how a successful call is recorded for unbackedClaims.
func doneKey(tool, args string) string {
	if tool != "task_action" {
		return tool
	}
	var in struct{ Action string }
	json.Unmarshal([]byte(args), &in)
	return tool + ":" + strings.TrimSpace(in.Action)
}

// claimsNudge asks the model to back its claims or correct them.
func claimsNudge(claims []unbackedClaim) string {
	var b strings.Builder
	b.WriteString("你的回复里说做了下面这些事，但这一轮没有成功调用对应的工具，所以它们实际上没有发生：\n")
	for _, c := range claims {
		b.WriteString("- 「" + c.clause + "」：要用 " + c.tools + "\n")
	}
	b.WriteString("现在要么调用工具把它做了（之后再回复他），要么重写回复，如实说你做了什么、没做什么。不要再说没做的事已经做了。")
	return b.String()
}
