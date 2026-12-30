package pm

import (
	"fmt"
	"strings"
	"testing"
)

func TestLongestChain(t *testing.T) {
	titles := []string{"存储", "接口", "界面", "文档"}
	deps := [][]string{{}, {"存储"}, {"接口", "T-9"}, {"存储"}}
	got := strings.Join(longestChain(titles, deps), ">")
	if got != "存储>接口>界面" {
		t.Fatalf("longest chain = %q", got)
	}
	// A cycle must not hang.
	if c := longestChain([]string{"a", "b"}, [][]string{{"b"}, {"a"}}); len(c) == 0 {
		t.Fatal("cycle: no chain")
	}
}

// A three-level chain in one batch runs on one bot at a time: refused without serial_reason, nothing is
// created; a fan-out (two tasks after one) and a chain with a reason go through.
func TestCreateTasksRefusesSerialChain(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task := func(title string, deps ...string) map[string]any {
		if deps == nil {
			deps = []string{}
		}
		return map[string]any{"title": title, "size": "small", "module": "m", "deps": deps,
			"criteria": []string{"当打开" + title + "时，应正常显示"}, "no_design_reason": "只改接口"}
	}
	chain := []map[string]any{task("存储层"), task("接口层", "存储层"), task("界面层", "接口层")}
	res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "direct_reason": "他说直接建", "tasks": chain})
	msg := fmt.Sprint(res["error"])
	if res["error"] == nil || !strings.Contains(msg, "3 级") || !strings.Contains(msg, "serial_reason") {
		t.Fatalf("chain not refused: %v", res)
	}
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("nothing should be created, got %d", len(tasks))
	}

	fan := []map[string]any{task("存储层"), task("接口层", "存储层"), task("后台任务", "存储层")}
	if res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "direct_reason": "他说直接建", "tasks": fan}); res["error"] != nil {
		t.Fatalf("fan-out refused: %v", res)
	}

	chain2 := []map[string]any{task("迁移表"), task("读新表", "迁移表"), task("删旧表", "读新表")}
	res = call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "direct_reason": "他说直接建", "serial_reason": "读新表要等表迁完；删旧表要等读路径切走", "tasks": chain2})
	if res["error"] != nil {
		t.Fatalf("chain with a reason refused: %v", res)
	}
}

func TestProposeTasksRefusesSerialChain(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task := func(title string, deps ...string) map[string]any {
		if deps == nil {
			deps = []string{}
		}
		return map[string]any{"title": title, "side": "后端", "module": "m", "deps": deps, "criteria": []string{"当调用时，应返回 200"}}
	}
	res := call(t, tl, "propose_tasks", map[string]any{"no_journey_reason": "互不相关", "summary": "分三步做", "tasks": []map[string]any{
		task("一"), task("二", "一"), task("三", "二"),
	}})
	if res["error"] == nil || !strings.Contains(fmt.Sprint(res["error"]), "serial_reason") {
		t.Fatalf("draft chain not refused: %v", res)
	}
}
