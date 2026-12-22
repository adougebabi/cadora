package store

import "testing"

// T-674 C1: each space keeps its own latest reason; the target space's reason is not overwritten by
// spaces that ask later and may not take the run at all.
func TestSkipBookKeepsTargetSpace(t *testing.T) {
	var b skipBook
	b.note("R-1", "vps", "My VPS", "空间「My VPS」的引擎「Claude」不可用：引擎额度已用完", 100)
	b.note("R-1", "lab", "lab", notAssignedReason, 200)
	b.note("R-1", "old", "old", "空间版本太旧，不能写方案（缺 plan-draft）", 150)
	b.note("R-1", "lab", "lab", notAssignedReason, 300)

	b.mu.Lock()
	defer b.mu.Unlock()
	if n, ok := b.skipFor("R-1", "vps"); !ok || n.Space != "My VPS" || n.At != 100 {
		t.Fatalf("target = %+v", n)
	}
	// No target (pool run): the latest reason from a space that may take it, not "not assigned".
	if n, _ := b.skipFor("R-1", ""); n.SpaceID != "old" {
		t.Fatalf("pool = %+v", n)
	}
	if skips := b.skipsOf("R-1"); len(skips) != 3 || skips[0].SpaceID != "lab" || skips[0].At != 300 {
		t.Fatalf("skips = %+v", skips)
	}
	// Only "not assigned" anywhere (the project has no space): that is the reason.
	b.last["R-2"] = map[string]SpaceSkip{"lab": {SpaceID: "lab", Space: "lab", Reason: notAssignedReason, At: 5}}
	if n, ok := b.skipFor("R-2", ""); !ok || n.Reason != notAssignedReason {
		t.Fatalf("unassigned = %+v", n)
	}
}
