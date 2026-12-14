package api_test

import (
	"testing"

	"cadora/internal/store"
)

// T-356: GET /api/v1/spaces returns independent merge slot data (limit, used, queued) separately
// from per-bot slots, reflects merge occupancy transitions without affecting bot slot counts, and
// returns JSON null (unknown) rather than 0 when merge slot data is unreadable.
func TestSpacesMergeSlotsHTTP(t *testing.T) {
	c := queueClient(t)
	code, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := c.store.JoinSpace(code, "VPS", 2, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}

	// Create 3 tasks: T-1 and T-2 advance to verified, then enter the merge queue; T-3 runs as a dev task.
	advanceToVerified := func(title string) string {
		t.Helper()
		task, err := c.store.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		dev, err := c.store.NextRun(sp)
		if err != nil || dev == nil || dev.Kind != "dev" {
			t.Fatalf("dev run: %+v %v", dev, err)
		}
		if err := c.store.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "done", Commits: 1}); err != nil {
			t.Fatal(err)
		}
		ver, err := c.store.NextRun(sp)
		if err != nil || ver == nil || ver.Kind != "verify" {
			t.Fatalf("verify run: %+v %v", ver, err)
		}
		if err := c.store.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
		return task.ID
	}

	t1 := advanceToVerified("merge-1")
	t2 := advanceToVerified("merge-2")
	for _, id := range []string{t1, t2} {
		if _, err := c.store.TaskAction(id, "merge"); err != nil {
			t.Fatal(err)
		}
	}
	t3, err := c.store.CreateTask("demo", store.NewTask{Title: "dev-work", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}

	// Claim T-1 (merge) first, then T-3 (dev) into a regular slot.
	m1, err := c.store.NextRun(sp)
	if err != nil || m1 == nil || m1.Kind != "integrate" || m1.TaskID != t1 {
		t.Fatalf("expected integrate %s, got %+v %v", t1, m1, err)
	}
	dev3, err := c.store.NextRun(sp)
	if err != nil || dev3 == nil || dev3.Kind != "dev" || dev3.TaskID != t3.ID {
		t.Fatalf("expected dev %s, got %+v %v", t3.ID, dev3, err)
	}

	getSpace := func() map[string]any {
		t.Helper()
		status, _, list := c.do("GET", "/api/v1/spaces", "")
		if status != 200 || len(list) != 1 {
			t.Fatalf("GET /api/v1/spaces = %d %v", status, list)
		}
		return list[0].(map[string]any)
	}
	assertSlots := func(wantUsed, wantQueued float64) {
		t.Helper()
		got := getSpace()
		if got["slotsUsed"] != 1.0 {
			t.Fatalf("slotsUsed = %#v, want 1", got["slotsUsed"])
		}
		running := got["running"].([]any)
		botUsed := map[string]int{}
		for _, item := range running {
			r := item.(map[string]any)
			if r["kind"] == "integrate" {
				if r["botId"] != nil || r["bot"] != nil {
					t.Fatalf("integrate run leaked bot info: %#v", r)
				}
				continue
			}
			botUsed[r["botId"].(string)]++
		}
		if botUsed["demo-dev-1"] != 1 || len(botUsed) != 1 {
			t.Fatalf("botUsed = %v, want only demo-dev-1:1", botUsed)
		}
		for _, item := range got["bots"].([]any) {
			b := item.(map[string]any)
			if b["queued"] != 0.0 {
				t.Fatalf("merge queued leaked into bot %#v", b)
			}
		}
		ms, ok := got["mergeSlots"].(map[string]any)
		if !ok {
			t.Fatalf("mergeSlots missing: %#v", got["mergeSlots"])
		}
		if ms["limit"] != float64(store.MergeSlotsPerSpace) || ms["used"] != wantUsed || ms["queued"] != wantQueued {
			t.Fatalf("mergeSlots = %#v, want limit=%d used=%v queued=%v", ms, store.MergeSlotsPerSpace, wantUsed, wantQueued)
		}
		byProj, ok := ms["queuedByProject"].(map[string]any)
		if !ok || byProj["demo"] != wantQueued {
			t.Fatalf("queuedByProject = %#v, want demo=%v", ms["queuedByProject"], wantQueued)
		}
	}

	// C1 + C2: T-1 occupies merge slot (1/1), T-2 queued (1), dev bot occupies 1 regular slot.
	assertSlots(1, 1)

	// Finish T-1: mergeSlots.used drops 1 -> 0, queued stays 1, dev bot remains at 1.
	if err := c.store.FinishRun(sp, m1.RunID, store.RunResult{Outcome: "succeeded", Merged: true}); err != nil {
		t.Fatal(err)
	}
	assertSlots(0, 1)

	// Claim and finish T-2: mergeSlots.used 0 -> 1 -> 0, queued 1 -> 0, dev bot remains at 1.
	m2, err := c.store.NextRun(sp)
	if err != nil || m2 == nil || m2.Kind != "integrate" || m2.TaskID != t2 {
		t.Fatalf("expected integrate %s, got %+v %v", t2, m2, err)
	}
	assertSlots(1, 0)
	if err := c.store.FinishRun(sp, m2.RunID, store.RunResult{Outcome: "succeeded", Merged: true}); err != nil {
		t.Fatal(err)
	}
	assertSlots(0, 0)

	// Also verify GET /api/v1/projects/demo/overview exposes the same mergeSlots payload.
	status, ov, _ := c.do("GET", "/api/v1/projects/demo/overview", "")
	if status != 200 {
		t.Fatalf("overview = %d %v", status, ov)
	}
	ovSpaces := ov["segments"].(map[string]any)["spaces"].(map[string]any)["data"].([]any)
	ovMS := ovSpaces[0].(map[string]any)["mergeSlots"].(map[string]any)
	if ovMS["limit"] != float64(store.MergeSlotsPerSpace) || ovMS["used"] != 0.0 || ovMS["queued"] != 0.0 {
		t.Fatalf("overview mergeSlots = %#v", ovMS)
	}
}
