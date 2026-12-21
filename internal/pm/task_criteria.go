package pm

import (
	"encoding/json"
	"fmt"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

func updateCriteriaParams() map[string]any {
	return obj(map[string]any{
		"id":              map[string]any{"type": "string", "description": "任务编号，如 T-551"},
		"failed_check_id": map[string]any{"type": "string", "description": "要修的原检查编号（get_task 的 checks[].id，如 c2）；验收 bot 判的标准（没有机器检查）写 ai-标准编号，如 ai-C2"},
		"reason":          map[string]any{"type": "string", "description": "原检查为什么失败，本次修正了什么"},
		"criteria": map[string]any{"type": "array", "description": "按 ID 修改现有标准的文本，只填要改的项", "items": obj(map[string]any{
			"id":   map[string]any{"type": "string", "description": "现有验收标准编号，如 C2"},
			"text": map[string]any{"type": "string", "description": "修改后的完整文本"},
		}, "id", "text")},
		"checks": map[string]any{"type": "array", "description": "按 ID 修改现有检查，只填要改的项。保留原来对应的验收标准", "items": obj(map[string]any{
			"id":       map[string]any{"type": "string", "description": "现有检查编号，如 c2"},
			"run":      map[string]any{"type": "string", "description": "从仓库根目录运行的命令，文件路径按目标分支校验。与 url 二选一"},
			"url":      map[string]any{"type": "string", "description": "HTTP 检查的路径或 URL，与 run 二选一"},
			"contains": strArr,
		}, "id")},
	}, "id", "failed_check_id", "reason")
}

func (t *tools) updateTaskCriteria(args string) (string, string) {
	var in struct {
		ID            string
		FailedCheckID string `json:"failed_check_id"`
		Reason        string
		Criteria      []model.Criterion
		Checks        []struct {
			ID, Run, URL string
			Contains     []string
		}
	}
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	if err := json.Unmarshal([]byte(args), &in); err != nil {
		return fail(fmt.Errorf("参数不对：%w", err))
	}
	in.ID = strings.ToUpper(strings.TrimSpace(in.ID))
	update := store.TaskCriteriaUpdate{
		Criteria: in.Criteria, FailedCheckID: strings.TrimSpace(in.FailedCheckID), Reason: in.Reason, SourceMessage: t.sourceMsg,
	}
	for _, c := range in.Checks {
		check := model.Check{ID: c.ID, Run: c.Run}
		if c.URL != "" {
			check.HTTP = &model.HTTPCheck{URL: c.URL, Has: c.Contains}
		}
		update.Checks = append(update.Checks, check)
	}
	if err := t.st.UpdateTaskCriteria(t.projectID, in.ID, update); err != nil {
		return fail(err)
	}
	return jsonText(map[string]any{"id": in.ID, "updated": true}), "修正了 " + in.ID + " 的验收标准"
}
