package store

import "testing"

// T-232: occupancy counts only live runs — running and still in that run's phase. A run whose task
// already merged is over: the space page, PM status and the scheduler's "slots full" check all drop it
// at once, before Sweep retires it.
func TestEndedRunsFreeSlotsAtOnce(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", sp)
	s.testExec(t, "UPDATE runs SET state='running',started=100,heartbeat=?,space_id=? WHERE task_id IN ('T-1','T-2')", s.now(), sp)
	s.testExec(t, "UPDATE tasks SET state='developing' WHERE id IN ('T-1','T-2')")

	occupancy := func(want int) {
		t.Helper()
		spaces, err := s.Spaces()
		if err != nil || len(spaces) != 1 || spaces[0].SlotsUsed != want || len(spaces[0].Running) != want {
			t.Fatalf("spaces: %+v %v, want %d", spaces, err, want)
		}
		st, err := s.Status("demo")
		if err != nil || st.RunningRuns != want || len(st.Spaces) != 1 || len(st.Spaces[0].Running) != want {
			t.Fatalf("status: %+v %v, want %d", st, err, want)
		}
		plan, err := s.SlotShares("demo")
		if err != nil || plan.Occupied != want {
			t.Fatalf("slot plan: %+v %v, want %d", plan, err, want)
		}
	}
	occupancy(2)
	if spec, err := s.NextRun(sp); err != nil || spec != nil {
		t.Fatalf("full space took work: %+v %v", spec, err)
	}

	// Both merged, but their runs were never closed (the 3/3 ghost on the space page).
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id IN ('T-1','T-2')")
	occupancy(0)
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != "T-3" {
		t.Fatalf("queued run not started after slots freed: %+v %v", spec, err)
	}

	// Sweep retires the ended runs for good.
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id IN ('T-1','T-2') AND state='running'").Scan(&left); err != nil || left != 0 {
		t.Fatal(left, err)
	}
}

// PM's project_status lists a space the project uses through its dev-space setting, not only by assignment.
func TestStatusListsSpacesFromSettings(t *testing.T) {
	s, sp := schedSetup(t)
	s.testExec(t, "DELETE FROM space_assignments")
	s.testExec(t, `UPDATE projects SET settings=json_set(settings,'$.devSpaces',json_array(?)) WHERE id='demo'`, sp)
	st, err := s.Status("demo")
	if err != nil || len(st.Spaces) != 1 {
		t.Fatalf("%+v %v", st, err)
	}
}
