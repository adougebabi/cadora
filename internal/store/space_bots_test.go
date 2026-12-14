package store

import (
	"encoding/json"
	"errors"
	"testing"

	"cadora/internal/model"
)

// T-333: the spaces read carries each run's bot, each bot's slot limit and queue, and its limit state.
func TestSpacesCarryBotSlots(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=5 WHERE id=?", sp)
	s.testExec(t, "UPDATE runs SET state='running',started=123,space_id=? WHERE task_id='T-1'", sp)
	s.testExec(t, "UPDATE runs SET state='running',kind='integrate',bot_id='',space_id=? WHERE task_id='T-2'", sp)
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-2'")
	read := func() (map[string]int, map[string]int, map[string]bool) {
		t.Helper()
		spaces, err := s.Spaces()
		if err != nil || len(spaces) != 1 {
			t.Fatal(spaces, err)
		}
		ms := spaces[0].MergeSlots
		if ms == nil || ms.Limit == nil || *ms.Limit != MergeSlotsPerSpace || ms.Used == nil || *ms.Used != 1 || ms.Queued == nil || *ms.Queued != 0 {
			t.Fatalf("mergeSlots = %+v", ms)
		}
		used, limit, limited := map[string]int{}, map[string]int{}, map[string]bool{}
		for _, r := range spaces[0].Running {
			if r.Kind == "integrate" {
				if r.BotID != "" || r.Bot != "" || spaces[0].SlotsUsed != 1 {
					t.Fatal(r, spaces[0].SlotsUsed)
				}
				continue
			}
			if r.BotID == "" {
				t.Fatalf("run without bot: %+v", r)
			}
			used[r.BotID]++
		}
		for _, b := range spaces[0].Bots {
			if b.ID == "demo-pm" {
				t.Fatalf("pm listed: %+v", b)
			}
			limit[b.ID] = b.SlotLimit
			limited[b.ID] = b.Limited
			if spaces[0].QueuedByBot[b.ID] != b.Queued {
				t.Fatal(spaces[0].QueuedByBot, b)
			}
		}
		return used, limit, limited
	}
	used, limit, limited := read()
	if used["demo-dev-1"] != 1 || limit["demo-dev-1"] != 5 || limited["demo-dev-1"] {
		t.Fatal(used, limit, limited)
	}
	if _, ok := limit["demo-verify-1"]; !ok {
		t.Fatal("verify bot missing", limit)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='limited',limit_reason='window exhausted',limited_until=1800000000000")
	if _, _, limited := read(); !limited["demo-dev-1"] {
		t.Fatal(limited)
	}
	// A pause for another bot leaves this one usable.
	s.testExec(t, "UPDATE engine_accounts SET limit_bot='someone-else'")
	if _, _, limited := read(); limited["demo-dev-1"] {
		t.Fatal(limited)
	}
}

// T-356 C1 & C2: merge slots are returned separately from per-bot slots, and occupancy transitions
// update mergeSlots without affecting any bot's slot usage or queue.
func TestSpacesSeparateMergeSlots(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium", "medium")
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("other", sp); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE spaces SET slots=4 WHERE id=?", sp)
	// T-1 runs as a regular dev task; T-2, T-3 (demo) and T-4 (other) are queued merges.
	s.testExec(t, "UPDATE runs SET state='running',started=100,space_id=? WHERE task_id='T-1'", sp)
	s.testExec(t, "UPDATE tasks SET state='developing' WHERE id='T-1'")
	s.testExec(t, "UPDATE tasks SET project_id='other',bot_id='other-dev-1' WHERE id='T-4'")
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id IN ('T-2','T-3','T-4')")
	s.testExec(t, "UPDATE runs SET kind='integrate',bot_id='',created=CASE task_id WHEN 'T-2' THEN 1 WHEN 'T-3' THEN 2 ELSE 3 END WHERE task_id IN ('T-2','T-3','T-4')")
	// A delayed merge (retryAt in the future) must not be counted as immediately queued.
	future := s.now() + 60_000
	s.testExec(t, `UPDATE runs SET result=? WHERE task_id='T-3'`, `{"retryAt":`+jsonInt(future)+`}`)

	check := func(wantUsed, wantQueued, wantDemoQ, wantOtherQ int) {
		t.Helper()
		spaces, err := s.Spaces()
		if err != nil || len(spaces) != 1 {
			t.Fatalf("spaces: %+v %v", spaces, err)
		}
		got := spaces[0]
		if got.SlotsUsed != 1 {
			t.Fatalf("slotsUsed = %d, want 1", got.SlotsUsed)
		}
		botUsed := map[string]int{}
		for _, r := range got.Running {
			if r.Kind == "integrate" {
				if r.BotID != "" || r.Bot != "" {
					t.Fatalf("integrate run leaked bot attribution: %+v", r)
				}
				continue
			}
			botUsed[r.BotID]++
		}
		if botUsed["demo-dev-1"] != 1 || len(botUsed) != 1 {
			t.Fatalf("botUsed = %v, want only demo-dev-1:1", botUsed)
		}
		for _, b := range got.Bots {
			if b.Queued != 0 {
				t.Fatalf("merge leaked into bot queue: %+v", b)
			}
		}
		ms := got.MergeSlots
		if ms == nil || ms.Limit == nil || ms.Used == nil || ms.Queued == nil {
			t.Fatalf("mergeSlots has unexpected nil: %+v", ms)
		}
		if *ms.Limit != MergeSlotsPerSpace || *ms.Used != wantUsed || *ms.Queued != wantQueued {
			t.Fatalf("mergeSlots = {limit:%d used:%d queued:%d}, want {%d %d %d}",
				*ms.Limit, *ms.Used, *ms.Queued, MergeSlotsPerSpace, wantUsed, wantQueued)
		}
		if ms.QueuedByProject["demo"] != wantDemoQ || ms.QueuedByProject["other"] != wantOtherQ {
			t.Fatalf("queuedByProject = %v, want demo=%d other=%d", ms.QueuedByProject, wantDemoQ, wantOtherQ)
		}
	}

	// Initially: 0 merges running, 2 merges immediately queued (demo:1, other:1; T-3 delayed).
	check(0, 2, 1, 1)

	// Clear retryAt on T-3: demo now has 2 queued merges.
	s.testExec(t, "UPDATE runs SET result='' WHERE task_id='T-3'")
	check(0, 3, 2, 1)

	// Claim T-2 onto the independent merge slot: used 0->1, queued 3->2, bot slots untouched.
	m1 := claimSlot(t, s, sp)
	if m1.Kind != "integrate" || m1.TaskID != "T-2" {
		t.Fatalf("claimed %+v, want integrate T-2", m1)
	}
	check(1, 2, 1, 1)

	// Finish T-2: used 1->0, queued stays 2, bot slots still untouched.
	if err := s.FinishRun(sp, m1.RunID, RunResult{Outcome: "succeeded", Merged: true}); err != nil {
		t.Fatal(err)
	}
	check(0, 2, 1, 1)

	// Even if an integrate run row carries a stale bot_id, bot attribution stays clean and
	// moving the task out of integrating frees mergeSlots.used immediately.
	m2 := claimSlot(t, s, sp)
	s.testExec(t, "UPDATE runs SET bot_id='demo-dev-1' WHERE id=?", m2.RunID)
	check(1, 1, 0, 1)
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", m2.TaskID)
	check(0, 1, 0, 1)
}

// T-356 C3: when merge slot data cannot be read, unavailable fields are unknown (nil / JSON null), never 0.
func TestSpacesMergeSlotsUnknownNotZero(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium")
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("other", sp); err != nil {
		t.Fatal(err)
	}

	// 1. All merge slot queries failing -> every field is nil (JSON null), never 0.
	spaces := []model.Space{{ID: sp, Projects: []string{"demo", "other"}}}
	s.fillMergeSlots(spaces, mergeSlotReader{
		limit:  func(*model.Space) (int, error) { return 0, errors.New("limit unreadable") },
		used:   func(string) (int, error) { return 0, errors.New("used unreadable") },
		queued: func(string) (int, error) { return 0, errors.New("queue unreadable") },
	})
	ms := spaces[0].MergeSlots
	if ms == nil || ms.Limit != nil || ms.Used != nil || ms.Queued != nil || len(ms.QueuedByProject) != 0 {
		t.Fatalf("expected all unknown (nil), got %+v", ms)
	}
	raw, err := json.Marshal(spaces[0])
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	wireMS, ok := decoded["mergeSlots"].(map[string]any)
	if !ok {
		t.Fatalf("wire mergeSlots = %#v", decoded["mergeSlots"])
	}
	for _, k := range []string{"limit", "used", "queued"} {
		v, exists := wireMS[k]
		if !exists || v != nil {
			t.Fatalf("wire mergeSlots.%s = %#v (exists=%v), want explicit JSON null", k, v, exists)
		}
	}

	// 2. Partial failure: only one project's merge queue is unreadable -> total queued is unknown (nil),
	// unreadable project is omitted from QueuedByProject, while readable project and limit/used remain known.
	spaces = []model.Space{{ID: sp, Projects: []string{"demo", "other"}}}
	s.fillMergeSlots(spaces, mergeSlotReader{
		limit: s.mergeSlotLimit,
		used:  s.mergeSlotsUsed,
		queued: func(pid string) (int, error) {
			if pid == "other" {
				return 0, errors.New("other queue unreadable")
			}
			return 2, nil
		},
	})
	ms = spaces[0].MergeSlots
	if ms == nil || ms.Limit == nil || *ms.Limit != MergeSlotsPerSpace || ms.Used == nil || *ms.Used != 0 || ms.Queued != nil {
		t.Fatalf("partial unknown = %+v", ms)
	}
	if _, hasOther := ms.QueuedByProject["other"]; hasOther || ms.QueuedByProject["demo"] != 2 {
		t.Fatalf("queuedByProject = %v, want only demo:2", ms.QueuedByProject)
	}

	// 3. Real Spaces() read when a queued integrate run has malformed result JSON:
	// Spaces() succeeds and reports mergeSlots.queued as unknown (nil), never 0.
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id='T-1'")
	s.testExec(t, "UPDATE runs SET kind='integrate',bot_id='',result='not-json' WHERE task_id='T-1'")
	got, err := s.Spaces()
	if err != nil || len(got) != 1 {
		t.Fatalf("spaces = %+v %v", got, err)
	}
	ms = got[0].MergeSlots
	if ms == nil || ms.Limit == nil || *ms.Limit != MergeSlotsPerSpace || ms.Used == nil || *ms.Used != 0 || ms.Queued != nil {
		t.Fatalf("malformed queue mergeSlots = %+v", ms)
	}
	if _, hasDemo := ms.QueuedByProject["demo"]; hasDemo {
		t.Fatalf("unreadable project demo must be omitted from queuedByProject: %v", ms.QueuedByProject)
	}
	if otherQ, hasOther := ms.QueuedByProject["other"]; !hasOther || otherQ != 0 {
		t.Fatalf("readable project other should remain known in queuedByProject: %v", ms.QueuedByProject)
	}
}

func jsonInt(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}
