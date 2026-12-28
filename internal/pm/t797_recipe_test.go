package pm

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// cadora: T-797 C1
func TestT797RecipeBootstrapAdvice(t *testing.T) {
	for _, recipe := range []string{"", "checks: []\n"} {
		got := recipeBrief(recipe)
		for _, want := range []string{"create_tasks", "design=false", "creates", "独立运行", "目标分支规则", "recipe preview-check"} {
			if !strings.Contains(got, want) {
				t.Fatalf("补建提示缺少 %q：%s", want, got)
			}
		}
	}
}

// cadora: T-797 C2
// cadora: T-797 C3
func TestT797RecipeDispatchPrecheck(t *testing.T) {
	for _, tc := range []struct {
		name, run, url, missing string
		creates                 []string
		confirm                 bool
	}{
		{name: "declared candidate and script", run: "cd .cadora/recipes && sh check.sh verify.yaml",
			creates: []string{"./.cadora/recipes/verify.yaml", ".cadora/recipes/check.sh"}, confirm: true},
		{name: "undeclared sibling", run: "sh .cadora/recipes/missing.sh",
			creates: []string{".cadora/recipes/verify.yaml"}, missing: ".cadora/recipes/missing.sh"},
		{name: "missing executable", run: "recipe-lint .cadora/recipes/verify.yaml",
			creates: []string{".cadora/recipes/verify.yaml"}, missing: "recipe-lint: not found"},
		{name: "missing preview for HTTP", url: "/health", missing: "没有可用的预览服务"},
		{name: "missing preview for command", run: `curl -f "$BASE_URL/health"`, missing: "没有可用的预览服务"},
		{name: "external HTTP URL", url: "https://example.org/health"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st, sp := opsSetup(t)
			facts := &store.RepoFacts{Target: "main", RepositoryPaths: []string{"README.md"}, CheckExecutables: []string{"sh", "curl"}}
			if err := st.SaveCheck(sp, "demo", toolsOK, nil, facts); err != nil {
				t.Fatal(err)
			}
			tl := toolset(st, "demo", "")
			tl.conv = "pm:demo"
			args := map[string]any{"summary": "补齐配方", "tasks": []map[string]any{{
				"title": "补建验收配方", "criteria": []string{"当运行配方检查时，应通过"},
				"creates": tc.creates,
				"checks":  []map[string]any{{"criterion": 1, "run": tc.run, "url": tc.url}},
			}}}
			if tc.name == "undeclared sibling" {
				args["tasks"].([]map[string]any)[0]["areas"] = []string{".cadora/recipes/"}
			}
			var result map[string]any
			if tc.confirm {
				if draft := call(t, tl, "propose_tasks", args); draft["error"] != nil {
					t.Fatalf("propose: %v", draft)
				}
				result = call(t, tl, "confirm_draft", map[string]any{})
			} else {
				result = call(t, tl, "create_tasks", args)
			}
			tasks, err := st.Tasks("demo")
			if err != nil {
				t.Fatal(err)
			}
			if tc.missing != "" {
				msg, _ := result["error"].(string)
				if len(tasks) != 0 || !strings.Contains(msg, "检查 c1") || !strings.Contains(msg, tc.missing) {
					t.Fatalf("expected check c1 to report %q before dispatch: %v", tc.missing, result)
				}
				return
			}
			if result["error"] != nil || len(tasks) != 1 || len(tasks[0].Checks) != 1 || tasks[0].Checks[0].Run != tc.run {
				t.Fatalf("expected one task with its real check retained: %v, %+v", result, tasks)
			}
		})
	}
}
