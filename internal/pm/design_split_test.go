package pm

import (
	"fmt"
	"strings"
	"testing"
)

// A designed task that also carries backend code would make that code wait for the prototype: refused, the
// split (backend now, interface after the prototype) goes through, and design_split_ok lets a small one pass.
func TestDesignedTaskWithBackendIsSplit(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	mixed := map[string]any{"title": "收藏功能", "size": "medium", "module": "收藏", "deps": []string{}, "design": true,
		"areas": []string{"internal/store/favorites.go", "web/src/pages/favorites.tsx"}, "criteria": []string{"当点收藏时，应出现在收藏页"}}
	res := call(t, tl, "propose_tasks", map[string]any{"summary": "做收藏", "tasks": []map[string]any{mixed}})
	if res["error"] == nil || !strings.Contains(fmt.Sprint(res["error"]), "拆成两个任务") {
		t.Fatalf("mixed designed task not refused: %v", res)
	}
	split := []map[string]any{
		{"title": "收藏接口", "size": "small", "module": "收藏", "deps": []string{}, "side": "后端",
			"areas": []string{"internal/store/favorites.go"}, "criteria": []string{"当调用收藏接口时，应返回 200"}},
		{"title": "收藏页", "size": "small", "module": "收藏", "deps": []string{"收藏接口"}, "side": "前端", "design": true,
			"areas": []string{"web/src/pages/favorites.tsx"}, "criteria": []string{"当点收藏时，应出现在收藏页"}},
	}
	if res := call(t, tl, "propose_tasks", map[string]any{"summary": "接口先做，界面等原型", "journey": map[string]any{"text": "点收藏 → 打开收藏页 → 看到它"}, "tasks": split}); res["error"] != nil {
		t.Fatalf("split refused: %v", res)
	}
	if res := call(t, tl, "propose_tasks", map[string]any{"summary": "做收藏", "design_split_ok": "后端只加一个字段", "tasks": []map[string]any{mixed}}); res["error"] != nil {
		t.Fatalf("with design_split_ok: %v", res)
	}
}
