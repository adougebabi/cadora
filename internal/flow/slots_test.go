package flow

import (
	"reflect"
	"strings"
	"testing"
)

func TestSlotShares(t *testing.T) {
	d := []SlotDemand{{BotID: "a", Queued: 5, HasQuota: true}, {BotID: "b", Queued: 5, HasQuota: true}, {BotID: "c", Queued: 5, HasQuota: true, ActiveParent: "T-7"}}
	for _, tc := range []struct{ total, n, base, flex int }{{4, 3, 1, 1}, {4, 2, 2, 0}, {4, 1, 4, 0}, {8, 3, 2, 2}, {0, 3, 0, 0}, {4, 0, 0, 0}} {
		p := PlanSlots(tc.total, 0, d[:tc.n])
		if p.Flexible != tc.flex {
			t.Fatal(p)
		}
		sum := 0
		for _, b := range p.Bots {
			if b.Guaranteed != tc.base || b.Target != b.Additional || b.Reason == "" {
				t.Fatal(p)
			}
			sum += b.Target
		}
		if tc.n > 0 && sum != tc.total {
			t.Fatal(p)
		}
		if tc.flex > 0 && (p.Bots[2].Flexible != 1 || !strings.Contains(p.Bots[2].Reason, "T-7")) {
			t.Fatal(p)
		}
	}
}

func TestSlotRotation(t *testing.T) {
	d := make([]SlotDemand, 5)
	for i := range d {
		d[i] = SlotDemand{BotID: string(rune('a' + i)), Queued: 3, HasQuota: true}
	}
	for round := 0; round < 5; round++ {
		p := PlanSlots(2, 0, d)
		if !reflect.DeepEqual(p, PlanSlots(2, 0, d)) {
			t.Fatal("query moved rotation")
		}
		for i, b := range p.Bots {
			want := 0
			if i == round*2%5 || i == (round*2+1)%5 {
				want = 1
				d[i].LastStart = int64(2*round + 1)
				if i == (round*2+1)%5 {
					d[i].LastStart++
				}
			}
			if b.Additional != want || b.Guaranteed != 1 {
				t.Fatal(round, p)
			}
		}
	}
	// Simultaneous starts tie in team order, then yield to older starts.
	for i := range d {
		d[i].LastStart = 10
	}
	seen := map[string]bool{}
	for round := 0; round < 3; round++ {
		for i, b := range PlanSlots(2, 0, d).Bots {
			if b.Additional == 1 {
				seen[b.BotID] = true
				d[i].LastStart = int64(11 + round)
			}
		}
	}
	if len(seen) != len(d) {
		t.Fatal(seen)
	}
	for i := range d {
		d[i].LastStart = 10
	}
	d[0].Running = 1
	p := PlanSlots(2, 1, d)
	if p.Bots[0].Additional != 0 || p.Bots[1].Additional != 1 {
		t.Fatal(p)
	}
}

func TestSlotRecovery(t *testing.T) {
	d := []SlotDemand{{BotID: "a", Running: 2, Queued: 3}, {BotID: "b", Running: 1, Queued: 5, HasQuota: true}, {BotID: "c", HasQuota: true}}
	p := PlanSlots(4, 3, d)
	if p.Eligible != 1 || p.Bots[1].Target != 4 || p.Bots[1].Additional != 1 || p.Bots[0].Running != 2 || p.Bots[0].Target != 0 {
		t.Fatal(p)
	}
	d[0].HasQuota = true
	d[1].Running = 2
	d[2].Queued = 1
	p = PlanSlots(4, 4, d)
	for _, b := range p.Bots {
		if b.Additional != 0 {
			t.Fatal(p)
		}
	}
	d[1].Running--
	p = PlanSlots(4, 3, d)
	if p.Bots[2].Additional != 1 || p.Bots[0].Running != 2 {
		t.Fatal(p)
	}
}

func TestSlotOfflineCapacity(t *testing.T) {
	p := PlanAvailableSlots(6, 1, 3, []SlotDemand{{BotID: "a", Queued: 8, HasQuota: true}})
	if p.Free != 2 || p.Bots[0].Target != 6 || p.Bots[0].Additional != 2 {
		t.Fatal(p)
	}
}
