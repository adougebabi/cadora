package pm

import (
	"encoding/json"
	"strings"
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

// sendBack records n send-backs of a task the way the flow does (a dispatch line marked rework).
func sendBack(t *testing.T, st *store.Store, id string, n int) {
	t.Helper()
	for i := 0; i < n; i++ {
		if _, err := st.PostMessage("group:demo", "pm", "dispatch", map[string]any{"taskId": id, "note": "被你打回（第 1 次），请重新检查", "rework": true}); err != nil {
			t.Fatal(err)
		}
	}
}

// After a hotspot retrospective PM may not retry the task until the person answers "continue", unless it
// passes the person's own words.
func TestRetroHoldBlocksRetry(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, err := st.CreateTask("demo", store.NewTask{Title: "头像动效", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	sendBack(t, st, task.ID, store.RetroReworkHot)
	jobs, err := st.DueRetros()
	if err != nil {
		t.Fatal(err)
	}
	var hot *store.RetroJob
	for i := range jobs {
		if jobs[i].Kind == store.RetroHotspotRun {
			hot = &jobs[i]
		}
	}
	if hot == nil {
		t.Fatalf("no hotspot in %+v", jobs)
	}
	dec, err := st.OpenRetroDecision(hot)
	if err != nil {
		t.Fatal(err)
	}
	held := func(args map[string]any) bool {
		raw, _ := json.Marshal(args)
		out, _ := tl.run("task_action", string(raw))
		return strings.Contains(out, "等他") && strings.Contains(out, "hotspot_ok")
	}
	if !held(map[string]any{"id": task.ID, "action": "retry"}) {
		t.Fatal("retry must be held")
	}
	if held(map[string]any{"id": task.ID, "action": "retry", "hotspot_ok": "继续吧，按你说的改"}) {
		t.Fatal("the person's words let it through")
	}
	if held(map[string]any{"id": task.ID, "action": "pause"}) {
		t.Fatal("pause is never held")
	}
	if _, _, err := st.DecideWithReplyAs(dec, store.RetroOptContinue, ""); err != nil {
		t.Fatal(err)
	}
	if held(map[string]any{"id": task.ID, "action": "retry"}) {
		t.Fatal("continue releases the hold")
	}
}
