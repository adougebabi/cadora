package pm

import (
	"slices"
	"strings"
	"testing"

	"cadora/internal/store"
)

// T-170: PM has the read-only diagnosis tools, may use them while reporting, and gets the reason when a
// look fails instead of an empty result.
func TestDiagnosisTools(t *testing.T) {
	st, sp := opsSetup(t)
	tl := toolset(st, "demo", "")
	var names []string
	for _, d := range tl.defs() {
		names = append(names, d.Function.Name)
	}
	for _, want := range []string{"diagnose", "engine_quota", "task_log"} {
		if !slices.Contains(names, want) || !slices.Contains(reportTools, want) {
			t.Fatalf("%s missing: %v %v", want, names, reportTools)
		}
	}
	task, _ := st.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	st.Sweep()
	d := call(t, tl, "diagnose", nil)
	if d["verdict"] != "healthy" || d["scheduler"].(map[string]any)["lastAdvance"] == "" || d["spaces"].(map[string]any)["online"].(float64) != 1 {
		t.Fatalf("diagnose: %v", d)
	}
	if res := call(t, tl, "task_log", map[string]any{"id": task.ID}); res["available"] != false || !strings.Contains(res["error"].(string), "取不到日志") {
		t.Fatalf("no run yet: %v", res)
	}
	run, _ := st.NextRun(sp)
	st.RunEvents(sp, run.RunID, []store.RunEvent{{Kind: "log", Text: "go test ./..."}, {Kind: "log", Text: "FAIL cadora/internal/api"}})
	res := call(t, tl, "task_log", map[string]any{"id": task.ID, "lines": 1})
	if res["available"] != true || res["run"] != run.RunID || len(res["lines"].([]any)) != 1 || !strings.Contains(res["lines"].([]any)[0].(string), "FAIL") {
		t.Fatalf("tail: %v", res)
	}
	if q := call(t, tl, "engine_quota", map[string]any{"engine": "nope"}); q["note"] == nil {
		t.Fatalf("no such engine: %v", q)
	}
	st.Close()
	if q := call(t, tl, "engine_quota", nil); q["available"] != false || !strings.Contains(q["error"].(string), "取不到") {
		t.Fatalf("closed: %v", q)
	}
	if d := call(t, tl, "diagnose", nil); d["verdict"] != "unknown" {
		t.Fatalf("closed: %v", d)
	}
}
