package pm

import (
	"testing"

	"cadora/internal/store"
)

// PM's retro tool returns the period's digest: totals and the issue list, read-only.
func TestRetroTool(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	if _, err := st.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	res := call(t, tl, "retro", map[string]any{"days": 3})
	if res["projectId"] != "demo" || res["totals"] == nil || res["issues"] == nil {
		t.Fatalf("retro = %v", res)
	}
	if until, since := res["until"].(float64), res["since"].(float64); until-since < 3*86400e3 || until-since > 3*86400e3+1 {
		t.Fatalf("window = %v..%v", since, until)
	}
	if res := call(t, tl, "retro", map[string]any{"days": 1000}); res["until"].(float64)-res["since"].(float64) > 90*86400e3+1 {
		t.Fatal("days must be capped at 90")
	}
}
