package flow

import "testing"

func TestProjectSharesFair(t *testing.T) {
	d := []ProjectSlotDemand{
		{ProjectID: "a", Demand: 8, FirstQueuedAt: 10, FirstRunID: "R1"},
		{ProjectID: "b", Demand: 8, FirstQueuedAt: 20, FirstRunID: "R2"},
		{ProjectID: "c", Demand: 1, FirstQueuedAt: 30, FirstRunID: "R3"},
	}
	g := PlanProjectSlots(6, d)
	if g[0].Share != 3 || g[1].Share != 2 || g[2].Share != 1 {
		t.Fatalf("shares = %#v, want 3,2,1", g)
	}
	if g[0].Share+g[1].Share+g[2].Share > 6 {
		t.Fatalf("allocated more slots than configured: %#v", g)
	}
	if g[0].Available != 3 || g[1].Available != 2 || g[2].Available != 1 {
		t.Fatalf("available = %#v", g)
	}
}

func TestProjectSharesBorrowAll(t *testing.T) {
	g := PlanProjectSlots(5, []ProjectSlotDemand{{ProjectID: "only", Demand: 20}})
	if len(g) != 1 || g[0].Share != 5 || g[0].Available != 5 {
		t.Fatalf("single project did not receive all slots: %#v", g)
	}
}

func TestProjectOrderByOccupancyThenQueue(t *testing.T) {
	d := []ProjectSlotDemand{
		{ProjectID: "late", Running: 1, Demand: 2, FirstQueuedAt: 1, FirstRunID: "R1"},
		{ProjectID: "early", Running: 0, Demand: 2, FirstQueuedAt: 99, FirstRunID: "R2"},
		{ProjectID: "same", Running: 0, Demand: 2, FirstQueuedAt: 10, FirstRunID: "R3"},
		{ProjectID: "done", Running: 4, Demand: 4, FirstQueuedAt: 0, FirstRunID: "R0"},
	}
	want := []string{"same", "early", "late"}
	got := ProjectSlotOrder(d)
	if len(got) != len(want) {
		t.Fatalf("order = %#v, want %#v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order = %#v, want %#v", got, want)
		}
	}
}

func TestProjectSharesPriority(t *testing.T) {
	d := []ProjectSlotDemand{
		{ProjectID: "priority-a", Demand: 4, Priority: true, FirstQueuedAt: 1, FirstRunID: "R1"},
		{ProjectID: "priority-b", Demand: 4, Priority: true, FirstQueuedAt: 2, FirstRunID: "R2"},
		{ProjectID: "regular", Demand: 4, FirstQueuedAt: 3, FirstRunID: "R3"},
	}
	g := PlanProjectSlots(4, d)
	if g[0].Share != 2 || g[1].Share != 2 || g[2].Share != 0 {
		t.Fatalf("priority projects were not filled fairly first: %#v", g)
	}
	if g[0].Share+g[1].Share+g[2].Share > 4 {
		t.Fatalf("allocated more slots than configured: %#v", g)
	}
}
