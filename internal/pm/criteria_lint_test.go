package pm

import (
	"fmt"
	"strings"
	"testing"
)

func TestLintCriterion(t *testing.T) {
	bad := map[string]string{
		"当打开设置页时，应保存按钮宽 120px":    "写死",
		"当打开首页时，应卡片间距 = 12px":     "写死",
		"当保存成功时，应显示「已保存到草稿箱」":     "精确文案",
		"当列表为空时，应提示文案为“还没有收藏的内容”": "精确文案",
	}
	for c, want := range bad {
		if got := strings.Join(lintCriterion(c, "他说：列表空的时候给个提示"), ";"); !strings.Contains(got, want) {
			t.Errorf("%s: got %q, want %q", c, got, want)
		}
	}
	good := []string{
		"当屏幕 390px 宽时，应不出现横向滚动条",
		"当在手机上打开时，应按钮命中区域 ≥ 44px",
		"当打开首页时，应卡片间距不小于 12px",
		"当保存成功时，应显示「已保存」",             // in what he said
		"当请求 /api/v1/tasks 时，应返回 200", // no quoted copy
		"当打开页面时，应显示「.rail-pm」元素",      // a selector, not copy
	}
	for _, c := range good {
		if got := lintCriterion(c, "保存后提示已保存就行"); len(got) != 0 {
			t.Errorf("%s flagged: %v", c, got)
		}
	}
}

// Unverifiable criteria are refused before anything is created; criteria_ok lets a deliberate one through.
func TestCreateTasksRefusesUnverifiableCriteria(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task := map[string]any{"title": "保存按钮", "size": "small", "module": "m", "deps": []string{}, "no_design_reason": "只改尺寸",
		"criteria": []string{"当打开设置页时，应保存按钮宽 120px"}}
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{task}})
	if res["error"] == nil || !strings.Contains(fmt.Sprint(res["error"]), "criteria_ok") {
		t.Fatalf("not refused: %v", res)
	}
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("created %d", len(tasks))
	}
	res = call(t, tl, "create_tasks", map[string]any{"criteria_ok": "他原话：按钮就要 120px 宽，和设计稿一样", "tasks": []map[string]any{task}})
	if res["error"] != nil {
		t.Fatalf("with criteria_ok: %v", res)
	}
}
