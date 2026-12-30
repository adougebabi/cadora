package pm

// cadora: T-624 C4
// cadora: T-624 C5

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

// reportRepo stands in for a space's repository check: the target branch's files and its tools.
func reportRepo(t *testing.T, st *store.Store, sp string, items []store.CheckItem) {
	t.Helper()
	facts := &store.RepoFacts{Target: "main", Node: true, PackageManager: "pnpm",
		RepositoryPaths: []string{"go.mod", "internal/pm/pm.go", "internal/pm/tools.go", "web/package.json", "web/src/main.tsx", "scripts/ship_test.sh"}}
	if err := st.SaveCheck(sp, "demo", items, nil, facts); err != nil {
		t.Fatal(err)
	}
}

var toolsOK = []store.CheckItem{{Key: "read", OK: true}, {Key: "go", OK: true}, {Key: "node", OK: true}, {Key: "pm", OK: true}}

func taskCount(t *testing.T, st *store.Store) int {
	t.Helper()
	tasks, err := st.Tasks("demo")
	if err != nil {
		t.Fatal(err)
	}
	return len(tasks)
}

// C4: a check that cd's into a directory the target branch does not have is stopped before the task is
// queued, and PM is told the full command, the exit code and the error output in plain words.
func TestPrecheckStopsCheckOnMissingDirectory(t *testing.T) {
	st, sp := opsSetup(t)
	reportRepo(t, st, sp, toolsOK)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{
		"title": "服务端接口加分页", "criteria": []string{"当请求第二页时，应返回第二页数据"},
		"checks": []map[string]any{{"criterion": 1, "run": "cd server && npm test"}},
	}}})
	msg, _ := res["error"].(string)
	for _, want := range []string{"cd server && npm test", "退出码：2", "can't cd to server", "没有目录 server", "服务端接口加分页", "c1"} {
		if !strings.Contains(msg, want) {
			t.Fatalf("refusal should mention %q, got: %v", want, res)
		}
	}
	if created, _ := res["created"].([]any); len(created) != 0 {
		t.Fatalf("task with a broken check was created: %v", res)
	}
	if n := taskCount(t, st); n != 0 {
		t.Fatalf("task with a broken check entered the queue: %d tasks", n)
	}

	// A path read after cd is resolved inside that directory.
	res = call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{
		"title": "看板卡片加图标", "criteria": []string{"当打开看板时，应显示图标"}, "no_design_reason": "只加一个现成图标",
		"checks": []map[string]any{{"criterion": 1, "run": "cd web && grep -q Icon src/components/space/card.tsx"}},
	}}})
	if msg, _ := res["error"].(string); !strings.Contains(msg, "web/src/components/space/card.tsx") || !strings.Contains(msg, "No such file or directory") {
		t.Fatalf("grep of a missing file after cd should be stopped: %v", res)
	}

	// A tool every space reports missing is stopped too.
	reportRepo(t, st, sp, []store.CheckItem{{Key: "read", OK: true}, {Key: "node", OK: true}, {Key: "pm", Detail: "这台机器上没有 pnpm 命令"}})
	res = call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{
		"title": "前端类型检查", "criteria": []string{"当编译时，应没有类型错误"},
		"checks": []map[string]any{{"criterion": 1, "run": "cd web && pnpm exec tsc -b"}},
	}}})
	if msg, _ := res["error"].(string); !strings.Contains(msg, "pnpm: not found") || !strings.Contains(msg, "退出码：127") {
		t.Fatalf("missing tool should be stopped: %v", res)
	}
	if n := taskCount(t, st); n != 0 {
		t.Fatalf("stopped tasks entered the queue: %d tasks", n)
	}
}

// C4: with paths and tools in place the task is created and queued as before, once.
func TestPrecheckPassesGoodChecks(t *testing.T) {
	st, sp := opsSetup(t)
	reportRepo(t, st, sp, toolsOK)
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{{
		"title": "PM 工具加预检", "criteria": []string{"当建任务时，应先预检", "当编译时，应通过"},
		"checks": []map[string]any{
			{"criterion": 1, "run": "go test ./internal/pm/... -run TestPrecheck"},
			{"criterion": 2, "run": "cd web && pnpm exec tsc -b && grep -q root src/main.tsx"},
			{"criterion": 2, "run": "sh scripts/ship_test.sh"},
			// Slow or unclear commands are not judged: a new directory the check creates, an optional path.
			{"criterion": 2, "run": "mkdir -p out/e2e && cd out/e2e && ls"},
			{"criterion": 2, "run": "test -d server || echo skip"},
		},
	}}})
	created, _ := res["created"].([]any)
	if res["error"] != nil || len(created) != 1 {
		t.Fatalf("good checks were stopped: %v", res)
	}
	tasks, _ := st.Tasks("demo")
	if len(tasks) != 1 {
		t.Fatalf("want one task, got %d", len(tasks))
	}
	runs, _ := st.Runs(tasks[0].ID)
	if len(runs) > 1 {
		t.Fatalf("precheck made extra runs: %+v", runs)
	}
}

func TestPrecheckUsesVerificationSpaceExecutableInventory(t *testing.T) {
	for _, tc := range []struct {
		name, command, executables, missing string
		confirm                             bool
	}{
		{"missing python on draft confirmation", "python script.py", `["sh","go"]`, "python", true},
		{"missing custom tool", "ci-lint script.py", `["sh","python"]`, "ci-lint", false},
		{"available python", "python script.py", `["sh","python"]`, "", false},
		{"unknown inventory", "python script.py", `null`, "", false},
		{"modified PATH", `PATH="$PWD/bin:$PATH" python script.py`, `["sh"]`, "", false},
		{"explicit repo executable", "./python", `["sh"]`, "", false},
		{"shell builtin", "printf '%s\\n' ready", `["sh"]`, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st, sp := opsSetup(t)
			var facts store.RepoFacts
			// Use the space report's wire format so the same test can exercise an older server.
			if err := json.Unmarshal([]byte(`{"target":"main","repositoryPaths":["python","script.py"],"checkExecutables":`+tc.executables+`}`), &facts); err != nil {
				t.Fatal(err)
			}
			if err := st.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", OK: true}}, nil, &facts); err != nil {
				t.Fatal(err)
			}
			tl := toolset(st, "demo", "")
			tl.conv = "pm:demo"
			args := map[string]any{"summary": "补命令行检查", "tasks": []map[string]any{{
				"title": "检查脚本可用", "criteria": []string{"当运行检查时，应通过"},
				"checks": []map[string]any{{"criterion": 1, "run": tc.command}},
			}}}
			var res map[string]any
			if tc.confirm {
				draft := call(t, tl, "propose_tasks", args)
				if draft["error"] != nil {
					t.Fatalf("propose: %v", draft)
				}
				res = call(t, tl, "confirm_draft", map[string]any{})
			} else {
				res = call(t, tl, "create_tasks", args)
			}
			if tc.missing == "" {
				if n := taskCount(t, st); n != 1 || res["error"] != nil {
					t.Fatalf("wanted one queued task, got %d: %v", n, res)
				}
				return
			}
			msg, _ := res["error"].(string)
			for _, want := range []string{tc.command, "退出码：127", tc.missing + ": not found", "验收空间上找不到这个命令"} {
				if !strings.Contains(msg, want) {
					t.Errorf("refusal should mention %q, got: %v", want, res)
				}
			}
			if n := taskCount(t, st); n != 0 {
				t.Fatalf("task with missing tool entered queue: %d tasks", n)
			}
		})
	}
}

// C5: tasks without run checks, and projects whose spaces have not reported the target branch's files,
// are created, queued and ordered exactly as before; confirm_draft builds as before.
func TestPrecheckLeavesOtherCreationAlone(t *testing.T) {
	st, _ := opsSetup(t) // no repository inventory reported: nothing can be told, nothing is stopped
	tl := toolset(st, "demo", "")
	res := call(t, tl, "create_tasks", map[string]any{"no_journey_reason": "互不相关", "direct_reason": "直接建", "tasks": []map[string]any{
		{"title": "设置页加暗色模式", "criteria": []string{"当切换时，应变暗"}},
		{"title": "首页加载变快", "criteria": []string{"当打开首页时，应能看到标题"},
			"checks": []map[string]any{{"criterion": 1, "url": "/", "contains": []string{"root"}}}},
		{"title": "服务端测试", "criteria": []string{"当跑测试时，应通过"},
			"checks": []map[string]any{{"criterion": 1, "run": "cd server && npm test"}}},
	}})
	created, _ := res["created"].([]any)
	if res["error"] != nil || len(created) != 3 {
		t.Fatalf("creation changed: %v", res)
	}
	var queue []float64
	for _, c := range created {
		q, _ := c.(map[string]any)["Queue"].(float64)
		queue = append(queue, q)
	}
	if !(queue[0] < queue[1] && queue[1] < queue[2]) {
		t.Fatalf("queue order changed: %v", queue)
	}

	tl.conv = "pm:demo"
	draft := call(t, tl, "propose_tasks", map[string]any{"summary": "先修列表", "tasks": []map[string]any{
		{"title": "列表空状态文案", "criteria": []string{"当没有数据时，应提示为空"}},
	}})
	if draft["error"] != nil {
		t.Fatalf("propose: %v", draft)
	}
	built := call(t, tl, "confirm_draft", map[string]any{})
	if b, _ := built["created"].([]any); built["error"] != nil || len(b) != 1 {
		t.Fatalf("confirm_draft changed: %v", built)
	}
	if n := taskCount(t, st); n < 4 {
		t.Fatalf("the draft's task was not built: %d tasks", n)
	}
}
