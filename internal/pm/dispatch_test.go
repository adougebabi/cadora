package pm

import (
	"testing"
)

// C1 (T-171): asked why the queue does not move, PM looks directly: no investigation task, no queued
// run, no slot. Healing runs directly as well.
func TestDispatchQuestionsRunDirectly(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	before, _ := st.Tasks("demo")
	res := call(t, tl, "start_investigation", map[string]any{"question": "队列不动了，任务一直 ready，派工是不是停了？"})
	if res["direct"] != true || res["diagnosis"] == nil {
		t.Fatalf("dispatch question was not looked at directly: %v", res)
	}
	diag := call(t, tl, "diagnose_dispatch", map[string]any{})
	if _, ok := diag["stalled"]; !ok {
		t.Fatalf("diagnose_dispatch: %v", diag)
	}
	heal := call(t, tl, "heal_dispatch", map[string]any{})
	if heal["error"] != nil {
		t.Fatalf("heal_dispatch: %v", heal)
	}
	after, _ := st.Tasks("demo")
	if len(after) != len(before) {
		t.Fatalf("diagnosis created tasks: %d -> %d", len(before), len(after))
	}
	// Other questions still become investigations.
	inv := call(t, tl, "start_investigation", map[string]any{"question": "登录页偶尔白屏是怎么回事"})
	if inv["id"] == nil {
		t.Fatalf("ordinary investigation: %v", inv)
	}
}
