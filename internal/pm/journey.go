package pm

import (
	"fmt"
	"strings"

	"cadora/internal/model"
)

// journeyParam is the create_tasks and propose_tasks argument for store/journey.go.
var journeyParam = obj(map[string]any{
	"text":  map[string]any{"type": "string", "description": "整个功能的一条真实用法，用他的话写：谁、从哪里开始、一步步做什么、最后在哪里看到什么。例：在设置里点「连接 GitHub」→ 在 GitHub 上授权 → 回来显示已连接 → 提一条反馈 → 仓库里真的出现这条 issue。没有界面的后端，写谁调用、最后能查到什么变化。不写实现细节"},
	"needs": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "走通要用、只有他能给的东西：账号、密钥、授权、要注册的应用，写清在哪里填。建任务前就在回复里告诉他，不要等做完才说"},
}, "text")

// journeyError: a feature split into several tasks says how it will be proved as a whole, or why it need not.
// Tasks added to an existing container are part of its feature, whose walk waits for them.
func journeyError(in dispatchArgs) error {
	if len(in.Tasks) < 2 || strings.TrimSpace(in.NoJourney) != "" || (in.Journey != nil && strings.TrimSpace(in.Journey.Text) != "") {
		return nil
	}
	for _, t := range in.Tasks {
		if strings.TrimSpace(t.Parent) == "" {
			return fmt.Errorf("拆成了 %d 个任务，要写 journey：整个功能的一条真实用法，全部合并后会在真实服务上按它走一遍，走通才算完成。几个任务互不相关、合起来不是一个功能时，在 no_journey_reason 里说明", len(in.Tasks))
		}
	}
	return nil
}

// journeyDetail is the journey as the draft shows it; he confirms this rather than the tasks' criteria.
func journeyDetail(j *model.Journey) string {
	if j == nil || strings.TrimSpace(j.Text) == "" {
		return ""
	}
	out := "**做完后会这样走一遍，走通才算完成**\n" + strings.TrimSpace(j.Text)
	if len(j.Needs) > 0 {
		out += "\n\n**需要你先备好**\n- " + strings.Join(j.Needs, "\n- ")
	}
	return out + "\n\n"
}
