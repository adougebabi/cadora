package pm

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

func opsSetup(t *testing.T) (*store.Store, string) {
	t.Helper()
	return opsSetupAt(t, ":memory:")
}

func opsSetupAt(t *testing.T, path string) (*store.Store, string) {
	t.Helper()
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.DataDir = t.TempDir()
	if _, err := st.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "box", 1, nil, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}})
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", sp)
	return st, sp
}

func call(t *testing.T, tl *tools, name string, args any) map[string]any {
	t.Helper()
	raw, _ := json.Marshal(args)
	out, _ := tl.run(name, string(raw))
	var res map[string]any
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		t.Fatalf("%s: %s", name, out)
	}
	return res
}

// Asked to redo something, PM used to create the task again; a near-identical open task is now refused
// and PM is pointed at task_action.
func TestCreateTasksRefusesDuplicates(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	first := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{"title": "设置页加暗色模式", "criteria": []string{"当切换时，应变暗"}}}})
	if n := len(first["created"].([]any)); n != 1 {
		t.Fatalf("first: %v", first)
	}
	again := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "tasks": []map[string]any{
		{"title": "设置页 加暗色模式。", "criteria": []string{"当切换时，应变暗"}},
		{"title": "首页加载慢", "criteria": []string{"当打开时，应在 1 秒内显示"}},
	}})
	if again["notCreated"] == nil || !strings.Contains(again["notCreatedWhy"].(string), "task_action") {
		t.Fatalf("duplicate not refused: %v", again)
	}
	if n := len(again["created"].([]any)); n != 1 {
		t.Fatalf("the different task should still be created: %v", again)
	}
	forced := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{"title": "设置页加暗色模式", "criteria": []string{"当切换时，应变暗"}, "duplicate_ok": true}}})
	if n := len(forced["created"].([]any)); n != 1 {
		t.Fatalf("duplicate_ok: %v", forced)
	}
}

func TestSimilarTitles(t *testing.T) {
	for _, c := range []struct {
		a, b string
		same bool
	}{
		{"收藏夹空状态", "收藏夹 空状态", true},
		{"设计：收藏夹空状态页", "收藏夹空状态页", true},
		{"换装接口偶发超时", "换装接口偶发超时排查", true},
		{"设置页加暗色模式", "首页加载慢", false},
		{"空间页显示槽位", "空间页显示磁盘占用", false},
	} {
		if got := dice(normTitle(c.a), normTitle(c.b)) >= 0.8 || strings.Contains(normTitle(c.a), normTitle(c.b)) || strings.Contains(normTitle(c.b), normTitle(c.a)); got != c.same {
			t.Errorf("%q vs %q: similar=%v", c.a, c.b, got)
		}
	}
}

// PM can look into the project and act on an existing task instead of only creating new ones.
func TestStatusRunsAndTaskAction(t *testing.T) {
	st, sp := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, _ := st.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, _ := st.NextRun(sp)
	st.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "log", Text: "→ 运行 go test ./..."}, {Kind: "log", Text: "FAIL: TestX"}})
	st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: "测试没过"})

	status := call(t, tl, "project_status", nil)
	raw, _ := json.Marshal(status)
	for _, want := range []string{`"spaces"`, `"box"`, `"waitingOnPerson"`, `"recentProblems"`, "测试没过"} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("status lacks %s: %s", want, raw)
		}
	}

	runs := call(t, tl, "task_runs", map[string]any{"id": task.ID})
	if log, _ := json.Marshal(runs["latestLog"]); !strings.Contains(string(log), "FAIL: TestX") {
		t.Fatalf("task_runs: %v", runs)
	}

	paused := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "pause"})
	if paused["state"] != "paused" {
		t.Fatalf("pause: %v", paused)
	}
	resumed := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "resume", "note": "先只改后端"})
	if resumed["state"] != "ready" {
		t.Fatalf("resume: %v", resumed)
	}
	next, _ := st.NextRun(sp)
	if next == nil || next.TaskID != task.ID || !strings.Contains(next.Brief, "先只改后端") {
		t.Fatalf("the note does not reach the next run: %+v", next)
	}
	if bad := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "merge"}); bad["error"] == nil {
		t.Fatal("unknown action accepted")
	}
}

// C3: PM passes labels when it creates a task; they show in the task detail and the list.
func TestCreateTasksWithLabels(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "登录页报错", "criteria": []string{"当登录时，应成功"}, "labels": []string{"bug", "登录"}},
	}})
	created := res["created"].([]any)
	if len(created) != 1 {
		t.Fatalf("create: %v", res)
	}
	id := created[0].(map[string]any)["ID"].(string)
	task, err := st.Task(id)
	if err != nil || strings.Join(task.Labels, ",") != "bug,登录" {
		t.Fatalf("task labels = %+v err=%v", task, err)
	}
	got := call(t, tl, "get_task", map[string]any{"id": id})
	if labels, _ := got["labels"].([]any); len(labels) != 2 || labels[0] != "bug" {
		t.Fatalf("get_task labels: %v", got)
	}
	if !strings.Contains(fmtJSON(t, tl, "list_tasks"), `"Labels":["bug","登录"]`) {
		t.Fatalf("list_tasks must show labels: %s", fmtJSON(t, tl, "list_tasks"))
	}
}

func fmtJSON(t *testing.T, tl *tools, name string) string {
	t.Helper()
	out, _ := tl.run(name, "{}")
	return out
}

func TestCreateTasksDispatchParent(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	for _, titles := range [][2]string{{"拖动排序", "输入框粘贴"}, {"首页快捷入口", "弹窗关闭按钮"}} {
		res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "title": "交互优化批次", "tasks": []map[string]any{{"title": titles[0], "no_design_reason": "他说不用出设计"}, {"title": titles[1], "no_design_reason": "他说不用出设计"}}})
		if res["error"] != nil || len(res["created"].([]any)) != 2 {
			t.Fatalf("dispatch: %v", res)
		}
	}
	tasks, err := st.Tasks("demo")
	if err != nil || len(tasks) != 5 {
		t.Fatalf("tasks: %+v %v", tasks, err)
	}
	for _, task := range tasks {
		if task.ID == "T-1" {
			if task.Kind != "parent" || task.Title != "交互优化批次" {
				t.Fatalf("parent: %+v", task)
			}
		} else if task.ParentID != "T-1" {
			t.Fatalf("child: %+v", task)
		}
	}
}

// T-99 C1–C4: a tool call creates one clickable card and concurrent picks produce one answer.
func TestPMDecisionCard(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	opts := []map[string]any{{"label": "提前", "recommended": true}, {"label": "不变"}, {"label": "稍后"}, {"label": "讨论"}, {"label": "其他"}}
	for _, n := range []int{1, 5, 2, 4} {
		got := call(t, tl, "ask_decision", map[string]any{"question": "要不要提前 T-90？", "options": opts[:n]})
		if n == 1 || n == 5 {
			if got["error"] == nil {
				t.Fatalf("accepted %d options", n)
			}
			continue
		}
		id := got["id"].(string)
		msgs, err := st.Messages("pm:demo")
		if err != nil || len(msgs) == 0 {
			t.Fatalf("missing decision: %v", err)
		}
		card := msgs[len(msgs)-1]
		options := card.Body["options"].([]any)
		if card.Kind != "decision" || card.Body["decisionId"] != id || len(options) != n || options[0].(map[string]any)["recommended"] != true {
			t.Fatalf("card: %+v", card)
		}
		results := make(chan error, 2)
		for range 2 {
			go func() { _, err := st.Decide(id, "o2"); results <- err }()
		}
		if a, b := <-results, <-results; (a == nil) == (b == nil) {
			t.Fatalf("expected one successful answer, got %v and %v", a, b)
		}
		after, err := st.Messages("pm:demo")
		if err != nil || len(after) != len(msgs)+1 || after[len(msgs)-1].Body["chosen"] != "o2" || after[len(msgs)].Body["text"] != "我选「不变」" {
			t.Fatalf("answers: %+v, %v", after, err)
		}
	}
}

// PM fixes a wrong dependency itself with set_deps instead of sending him to run a command.
func TestSetDepsTool(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	tl.confirmed = true
	made := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "title": "两步", "tasks": []map[string]any{
		{"title": "存储层", "criteria": []string{"当保存时，应写入"}},
		{"title": "接口层", "module": "订单", "criteria": []string{"当调用时，应返回"}, "deps": []string{"存储层"}},
	}})
	raw, _ := json.Marshal(made)
	tasks, _ := st.Tasks("demo")
	var first, second string
	for _, x := range tasks {
		switch x.Title {
		case "存储层":
			first = x.ID
		case "接口层":
			second = x.ID
		}
	}
	if got, _ := st.Task(second); got == nil || got.Module != "订单" || len(got.Deps) != 1 || got.Deps[0] != first {
		t.Fatalf("sibling title not resolved: %+v (%s)", got, raw)
	}
	if got := call(t, tl, "set_deps", map[string]any{"id": second, "deps": []string{}}); got["error"] != nil {
		t.Fatalf("clear: %v", got)
	}
	if bad := call(t, tl, "set_deps", map[string]any{"id": first, "deps": []string{"T-new-1"}}); bad["error"] == nil {
		t.Fatal("a dependency on nothing accepted")
	}
}

func TestCreateTasksWithPlatform(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "手机登录页报错", "criteria": []string{"当登录时，应成功"}, "areas": []string{"web/src/pages"}, "platform": "mobile", "labels": []string{"bug"}},
	}})
	if got := fmtJSON(t, tl, "list_tasks"); !strings.Contains(got, `"Labels":["bug","手机"]`) {
		t.Fatalf("create: %v, list: %s", res, got)
	}
}

func TestCreateTasksFiltersBatchParent(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "title": "订单改造", "tasks": []map[string]any{
		{"title": "导入历史记录", "criteria": []string{"当导入时，应保存数据"}},
		{"title": "展示订单列表", "criteria": []string{"当打开时，应显示订单"}, "deps": []string{"订单改造", "导入历史记录"}},
	}})
	created, ok := res["created"].([]any)
	if !ok || len(created) != 2 {
		t.Fatal(res)
	}
	task, err := st.Task(created[1].(map[string]any)["ID"].(string))
	if err != nil || task.ParentID == "" || len(task.Deps) != 1 || task.Deps[0] != created[0].(map[string]any)["ID"] {
		t.Fatalf("%v %v", task, err)
	}
}

// get_task looks at several tasks in one step, each with its latest runs (2026-12-22: get_task and
// task_runs were 92 of PM's tool calls in a day, one task at a time).
func TestGetTaskSeveralAtOnce(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "tasks": []map[string]any{
		{"title": "登录页报错", "criteria": []string{"当登录时，应成功"}},
		{"title": "注册页报错", "criteria": []string{"当注册时，应成功"}},
	}})
	created := res["created"].([]any)
	a, b := created[0].(map[string]any)["ID"].(string), created[1].(map[string]any)["ID"].(string)
	out, errText := tl.run("get_task", `{"ids":["`+a+`","`+b+`"]}`)
	if errText != "" || !strings.Contains(out, a) || !strings.Contains(out, b) || !strings.HasPrefix(strings.TrimSpace(out), "[") {
		t.Fatalf("get_task ids: %s %s", out, errText)
	}
	if !strings.Contains(out, "recentRuns") {
		t.Fatalf("get_task must carry the latest runs: %s", out)
	}
	if bad := call(t, tl, "get_task", map[string]any{}); bad["error"] == nil {
		t.Fatal("get_task without an id must fail")
	}
}

// back_to_dev hands a task waiting on verification to its dev bot: the next run is development and its brief
// carries PM's note (T-724: PM's retry kept requeuing verification while it said it had sent the task back).
func TestTaskActionBackToDev(t *testing.T) {
	st, sp := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, _ := st.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, _ := st.NextRun(sp)
	if err := st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Summary: "改好了", Commits: 1, FilesChanged: 1, HeadSHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.Task(task.ID); got.State != "verifying" {
		t.Fatalf("after dev: %s", got.State)
	}
	if bad := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "back_to_dev"}); bad["error"] == nil {
		t.Fatal("back_to_dev without a note accepted")
	}
	back := call(t, tl, "task_action", map[string]any{"id": task.ID, "action": "back_to_dev", "note": "在 mock 里补齐 todo 泳道的任务卡"})
	if back["state"] != "ready" {
		t.Fatalf("back_to_dev: %v", back)
	}
	next, _ := st.NextRun(sp)
	if next == nil || next.TaskID != task.ID || next.Kind != "dev" || !strings.Contains(next.Brief, "在 mock 里补齐 todo 泳道的任务卡") {
		t.Fatalf("next run is not development with PM's note: %+v", next)
	}
}
