package store

import (
	"strings"
	"testing"

	"cadora/internal/flow"
)

func TestSlotSharesSnapshot(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=5 WHERE id=?", sp)
	s.testExec(t, "UPDATE runs SET state='running',started=123,space_id=? WHERE task_id='T-1'", sp)
	s.testExec(t, "UPDATE runs SET state='running',kind='integrate',bot_id='',space_id=? WHERE task_id='T-2'", sp)
	read := func() flow.BotShare {
		t.Helper()
		p, err := s.SlotShares("demo")
		if err != nil || p.Total != 5 || p.Occupied != 2 || p.Free != 3 {
			t.Fatal(p, err)
		}
		for _, b := range p.Bots {
			if b.BotID == "demo-dev-1" && b.Running == 1 && b.LastStart == 123 {
				return b
			}
		}
		t.Fatal(p)
		return flow.BotShare{}
	}
	if b := read(); b.Queued != 1 || b.Target != 5 || b.Additional != 3 {
		t.Fatal(b)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='limited',limit_reason='window exhausted',limited_until=1800000000000")
	if b := read(); b.Target != 0 || b.Additional != 0 || !strings.Contains(b.Basis, "window exhausted") {
		t.Fatal(b)
	}
	s.testExec(t, "UPDATE engine_accounts SET state='ok'")
	if b := read(); b.Target != 5 || b.Additional != 3 {
		t.Fatal(b)
	}
	s.testExec(t, `UPDATE tasks SET deps='["T-1"]' WHERE id='T-3'`)
	if b := read(); b.Queued != 0 || b.Target != 0 {
		t.Fatal(b)
	}
}
