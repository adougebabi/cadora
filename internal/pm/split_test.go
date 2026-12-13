package pm

import (
	"fmt"
	"strings"
	"testing"
)

// T-167 went out as one large task: a single 70-minute session with 17M input tokens. A large task is
// refused with a hint to split it; nothing is created, and with a reason it goes through.
func TestCreateTasksRefusesLargeTask(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	large := map[string]any{"title": "引擎支持 API 模式", "size": "large", "criteria": []string{"当开启 API 模式时，应走 API"}}
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "设置页加开关", "size": "small", "criteria": []string{"当打开设置时，应看到开关"}},
		large,
	}})
	msg := fmt.Sprint(res["error"])
	if res["error"] == nil || !strings.Contains(msg, "引擎支持 API 模式") || !strings.Contains(msg, "拆") {
		t.Fatalf("large task not refused: %v", res)
	}
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("nothing should be created when one task is refused, got %d", len(tasks))
	}

	large["no_split_reason"] = "一次数据迁移，拆开会留下半迁移的库"
	ok := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{large}})
	if ok["error"] != nil {
		t.Fatalf("large task with a reason: %v", ok)
	}
}
