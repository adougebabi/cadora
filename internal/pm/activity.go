package pm

import (
	"encoding/json"
	"strings"
)

// Live steps (like Grok Bot's transcript): while PM works, its progress card lists what it actually does,
// one plain line per tool call ("看 T-532 的原型", "把 T-532 打回（10 条意见）"), instead of five fixed
// steps that read the same whatever it did. The card's shape (steps with label and state) is unchanged.

// maxShownSteps is how many of the latest actions the card shows; earlier ones fold into one line.
const maxShownSteps = 6

// toolActivity is a tool call in his words, before it runs.
func toolActivity(name, args string) string {
	var a struct {
		ID     string `json:"id"`
		TaskID string `json:"task_id"`
		Action string `json:"action"`
		Query  string `json:"query"`
	}
	json.Unmarshal([]byte(args), &a)
	id := strings.ToUpper(strings.TrimSpace(a.ID))
	if id == "" {
		id = strings.ToUpper(strings.TrimSpace(a.TaskID))
	}
	// on is "<verb> <id><what>" (看 T-532 的原型), or the fallback without a task (看原型).
	on := func(verb, what, fallback string) string {
		if id == "" {
			return fallback
		}
		return verb + " " + id + what
	}
	switch name {
	case "list_tasks":
		return "看任务列表"
	case "get_task":
		return on("看", " 的详情", "看任务详情")
	case "task_runs":
		return on("看", " 的运行记录", "看运行记录")
	case "task_log":
		return on("看", " 的运行日志", "看运行日志")
	case "view_prototype":
		return on("看", " 的原型", "看原型")
	case "review_prototype":
		return on("记下对", " 原型的看法", "记下对原型的看法")
	case "view_images":
		return "看你发的图"
	case "project_status":
		return "看项目整体情况"
	case "diagnose", "diagnose_dispatch":
		return "查派工状态"
	case "heal_dispatch":
		return "修复派工"
	case "engine_quota":
		return "查引擎额度"
	case "recall":
		if q := strings.TrimSpace(a.Query); q != "" {
			return "翻项目记忆：" + q
		}
		return "翻项目记忆"
	case "remember":
		return "记到项目记忆"
	case "read_knowledge":
		return "读规范 " + strings.TrimSpace(a.ID)
	case "propose_knowledge":
		return "写规范提案"
	case "record_constraint":
		return "记下你的约束"
	case "create_tasks":
		return "建任务"
	case "propose_tasks":
		return "写任务草案"
	case "confirm_draft":
		return "按草案建任务"
	case "move_task":
		return on("调整", " 的排队顺序", "调整排队顺序")
	case "set_deps":
		return on("改", " 的依赖", "改依赖")
	case "reassign_task":
		return on("改派", "", "改派任务")
	case "task_action":
		verb := map[string]string{"retry": "重跑", "pause": "暂停", "resume": "继续", "cancel": "取消"}[a.Action]
		if verb == "" {
			verb = "操作"
		}
		return on(verb, "", verb+"任务")
	case "send_back":
		return on("打回", "", "打回任务")
	case "ask_decision":
		return "给你发决策卡"
	case "start_investigation":
		return "发起调查"
	case "request_plan":
		return "请方案 bot 出方案"
	case "retro":
		return "拉复盘数据"
	}
	return name
}

// liveSteps is the progress card's steps: what PM did (done), what it does now (active), then writing the
// reply. Only the latest maxShownSteps actions are listed.
func liveSteps(actions []string, writing bool, interrupted bool) []map[string]string {
	shown := actions
	var out []map[string]string
	if n := len(actions); n > maxShownSteps {
		out = append(out, map[string]string{"label": "前面还做了 " + itoa(n-maxShownSteps) + " 件事", "state": "done"})
		shown = actions[n-maxShownSteps:]
	}
	for i, l := range shown {
		state := "done"
		if i == len(shown)-1 && !writing {
			state = "active"
		}
		out = append(out, map[string]string{"label": l, "state": state})
	}
	switch {
	case interrupted:
		out = append(out, map[string]string{"label": "写回复", "state": "interrupted"})
	case writing:
		out = append(out, map[string]string{"label": "写回复", "state": "active"})
	}
	return out
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}
