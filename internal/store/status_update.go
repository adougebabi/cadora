package store

import (
	"regexp"
	"strings"
)

type statusUpdate struct {
	level   string
	summary string
}

type statusAnomaly struct {
	Title   string `json:"title"`
	Summary string `json:"summary"`
	Base    string `json:"base,omitempty"`
	Head    string `json:"head,omitempty"`
}

const (
	statusMilestone = "milestone"
	statusAbnormal  = "abnormal"
	statusProcess   = "process"
)

func (u statusUpdate) addTo(body map[string]any) {
	body["level"], body["statusSummary"] = u.level, u.summary
}

func addStatusUpdate(conv, author, kind string, body map[string]any) {
	if author == "user" || (!strings.HasPrefix(conv, "group:") && !strings.HasPrefix(conv, "pm:")) ||
		body["quota"] != nil || body["decisionId"] != nil || body["draftState"] != nil {
		return
	}
	system, _ := body[systemNoticeKey].(bool)
	if !(kind == "event" && body["handoff"] == nil || kind == "text" && (system || author == "system")) {
		return
	}
	if body["level"] != nil && body["statusSummary"] != nil {
		return
	}
	text, _ := body["text"].(string)
	detail, _ := body["detail"].(string)
	alert, _ := body[alertKey].(bool)
	classifyStatusUpdate(text, detail, alert).addTo(body)
}

var (
	cleanupSizeRE = regexp.MustCompile(`释放(?:了)?\s*(不足\s*)?(\d+(?:\.\d+)?)\s*(GB|MB|字节)`)
	pushFailureRE = regexp.MustCompile(`^推送(?:失败|任务分支失败|到\s+\S+\s+失败)`)
)

func classifyStatusUpdate(text, detail string, alert bool) statusUpdate {
	text = strings.TrimSpace(text)
	has := func(phrases ...string) bool {
		for _, phrase := range phrases {
			if strings.Contains(text, phrase) {
				return true
			}
		}
		return false
	}
	if has("我清理了", "已清理", "清理工作目录") {
		summary := "清理空间资源"
		if has("工作目录") {
			summary = "清理工作目录"
		}
		if size := cleanupSizeRE.FindStringSubmatch(text); size != nil {
			summary += " " + size[1] + size[2] + size[3]
		} else if has("空间大小未知") {
			summary += "（容量未知）"
		}
		return statusUpdate{statusProcess, summary}
	}
	switch {
	case has("推送") && has("重跑") && has("流程外", "外部", "外推"):
		return statusUpdate{statusAbnormal, "外部推送触发重跑"}
	case has("推送失败", "推送任务分支失败", "推送被拒") || pushFailureRE.MatchString(text) || pushFailureRE.MatchString(strings.TrimSpace(detail)):
		return statusUpdate{statusAbnormal, "推送失败"}
	case has("暂缓自动合并", "暂停自动合并", "暂不自动合并", "没有自动合并") || has("我暂停了") && has("的合并"):
		return statusUpdate{statusAbnormal, "暂缓自动合并"}
	case has("额度受限", "额度用尽", "额度不足", "引擎受限", "触发了限流"):
		return statusUpdate{statusAbnormal, "额度受限"}
	case has("自动合并重试", "没合并成功，我再试一次") || has("我开始把") && has("合并到", "合并至") && has("次尝试"):
		return statusUpdate{statusProcess, "自动合并重试"}
	case has("没合并成功", "没能确认写入成功", "还没合进去"):
		return statusUpdate{statusAbnormal, "状态异常"}
	case has("确认并合并"):
		return statusUpdate{statusMilestone, "确认并合并"}
	case has("知识写入成功", "知识已写入"):
		return statusUpdate{statusMilestone, "知识写入成功"}
	case has("任务完成", "任务已完成", "个任务我都合并完了"):
		return statusUpdate{statusMilestone, "任务完成"}
	case has("合并成功", "成功合并", "合并完了", "无需再合并") || has("我把") && has("合并到") && has("了"):
		return statusUpdate{statusMilestone, "合并成功"}
	case has("我开始解决", "我解决了") && has("合并冲突"):
		return statusUpdate{statusProcess, "处理合并冲突"}
	case has("合并冲突", "同步冲突", "仍有冲突"):
		return statusUpdate{statusAbnormal, "合并冲突"}
	case has("卡住", "卡在", "停住了") && !has("好了", "恢复", "继续运行"):
		return statusUpdate{statusAbnormal, "任务卡住"}
	case has("写入路径") || strings.HasPrefix(strings.TrimSpace(detail), "写入路径"):
		return statusUpdate{statusProcess, "写入路径"}
	case has("拉取"):
		return statusUpdate{statusProcess, "拉取代码"}
	}
	level := statusProcess
	if alert {
		level = statusAbnormal
	}
	phrase, _, _ := strings.Cut(text, "\n")
	if end := strings.IndexAny(phrase, "。！？"); end >= 0 {
		phrase = phrase[:end]
	}
	return statusUpdate{level, firstNonEmpty(truncate(phrase, 28), "状态更新")}
}
