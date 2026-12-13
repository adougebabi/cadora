package pm

import (
	"slices"
	"strings"
	"testing"
)

// A redesign split into several dev tasks is designed once: the dev tasks of one create_tasks call that
// ask for design share one design task, and a later task can wait for that same design.
func TestCreateTasksShareOneDesign(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	tl.confirmed = true // the create_tasks internals, as run for a draft he agreed to
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "左侧栏与多项目分组", "brief": "侧栏外壳", "criteria": []string{"当打开首页时，应看到项目分组", "当宽度为 375 时，应不溢出"}, "design": true, "design_title": "改版：整体框架"},
		{"title": "任务看板多列视图", "brief": "看板四列", "criteria": []string{"当打开看板时，应看到四列", "当宽度为 375 时，应不溢出"}, "design": true},
		{"title": "群聊消息流与输入区", "brief": "群聊", "criteria": []string{"当打开群聊时，应看到派工卡片"}, "design": true},
	}})
	if res["error"] != nil {
		t.Fatalf("create_tasks: %v", res)
	}
	tasks, _ := st.Tasks("demo")
	var designs, devs int
	var design string
	for _, x := range tasks {
		if x.Kind != "parent" && x.ParentID != "T-1" {
			t.Fatalf("missing dispatch parent: %+v", x)
		}
		if x.Kind == "design" {
			designs++
			design = x.ID
			if x.Title != "设计：改版：整体框架" {
				t.Fatalf("design title = %q", x.Title)
			}
			if len(x.Criteria) != 4 { // the repeated 375 criterion counted once
				t.Fatalf("design criteria = %+v", x.Criteria)
			}
			for _, part := range []string{"左侧栏与多项目分组", "任务看板多列视图", "群聊消息流与输入区"} {
				if !strings.Contains(x.Brief, part) {
					t.Fatalf("design brief misses %s: %s", part, x.Brief)
				}
			}
		}
	}
	if designs != 1 {
		t.Fatalf("want one shared design task, got %d: %+v", designs, tasks)
	}
	for _, x := range tasks {
		if x.Kind == "dev" {
			devs++
			if !slices.Contains(x.Deps, design) {
				t.Fatalf("%s does not wait for %s: deps %v", x.ID, design, x.Deps)
			}
		}
	}
	if devs != 3 {
		t.Fatalf("want 3 dev tasks, got %d", devs)
	}

	messages, err := st.Messages("group:demo")
	if err != nil || len(messages) != 1 || messages[0].Kind != "dispatch_batch" || len(messages[0].Body["items"].([]any)) != 4 {
		t.Fatalf("one shared design and three dev tasks in a single dispatch: %+v %v", messages, err)
	}

	// A later dev task hangs on the open design instead of getting its own.
	more := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "看板接真实数据", "criteria": []string{"当有任务时，应显示在看板"}, "design_task": design},
	}})
	if more["error"] != nil {
		t.Fatalf("create_tasks with design_task: %v", more)
	}
	tasks, _ = st.Tasks("demo")
	designs = 0
	for _, x := range tasks {
		if x.Kind == "design" {
			designs++
		}
		if x.Title == "看板接真实数据" && !slices.Contains(x.Deps, design) {
			t.Fatalf("new task deps = %v", x.Deps)
		}
	}
	if designs != 1 {
		t.Fatalf("design_task created another design task")
	}

	// Separate groups still get separate designs.
	sep := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "登录页换背景", "criteria": []string{"当打开登录页时，应看到新背景"}, "design": true, "design_group": "a"},
		{"title": "设置页加头像上传", "criteria": []string{"当上传头像时，应显示预览"}, "design": true, "design_group": "b"},
	}})
	if sep["error"] != nil {
		t.Fatalf("create_tasks groups: %v", sep)
	}
	tasks, _ = st.Tasks("demo")
	designs = 0
	for _, x := range tasks {
		if x.Kind == "design" {
			designs++
		}
	}
	if designs != 3 {
		t.Fatalf("want 3 design tasks after two separate groups, got %d", designs)
	}
}
