package store

import "testing"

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
		used, limit, limited := map[string]int{}, map[string]int{}, map[string]bool{}
		for _, r := range spaces[0].Running {
			if r.Kind == "integrate" {
				if r.BotID != "" || spaces[0].SlotsUsed != 1 {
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
