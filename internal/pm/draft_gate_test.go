package pm

import (
	"strings"
	"testing"
)

// create_tasks refuses a bigger request without an agreed draft, unless he said to skip it.
func TestCreateTasksNeedsDraftForBigRequests(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	three := `{"tasks":[{"title":"一","criteria":["当甲时，应乙"]},{"title":"二","criteria":["当甲时，应乙"]},{"title":"三","criteria":["当甲时，应乙"]}]}`
	if out, _ := tl.run("create_tasks", three); !strings.Contains(out, "propose_tasks") {
		t.Fatalf("3 tasks without a draft: %s", out)
	}
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("built anyway: %+v", tasks)
	}
	direct := strings.Replace(three, `{"tasks"`, `{"direct_reason":"直接建，不用给我看","no_journey_reason":"互不相关","tasks"`, 1)
	if out, _ := tl.run("create_tasks", direct); strings.Contains(out, "error") {
		t.Fatalf("he said to skip the draft: %s", out)
	}
	two := `{"tasks":[{"title":"四","criteria":["当甲时，应乙"]}]}`
	if out, _ := tl.run("create_tasks", two); strings.Contains(out, "propose_tasks") {
		t.Fatalf("a small request needs no draft: %s", out)
	}
}
