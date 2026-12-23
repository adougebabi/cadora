package store

import (
	"testing"

	"cadora/internal/model"
)

// cadora: T-744 C1
// cadora: T-744 C2
// cadora: T-744 C3
// Two projects share one space: each run carries its project, a project's running/queued counts leave
// out the other project's runs, and the space's occupied slots are split into "this project" and
// "other projects" instead of one number. A run whose project cannot be told is unknown, never 0 or "".
func TestProjectSlotsAcrossProjects(t *testing.T) {
	s, sp := schedSetup(t)
	s.testExec(t, "UPDATE spaces SET slots=4")
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("other", sp); err != nil {
		t.Fatal(err)
	}
	otherBot := ""
	bots, err := s.Bots("other")
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range bots {
		if b.Role == "dev" {
			otherBot = b.ID
		}
	}
	if otherBot == "" {
		t.Fatalf("no dev bot in other: %+v", bots)
	}
	// Other project: two running. Demo: one running.
	for _, title := range []string{"o1", "o2"} {
		if _, err := s.CreateTask("other", NewTask{Title: title, Bot: otherBot}); err != nil {
			t.Fatal(err)
		}
	}
	claimed := map[string]int{}
	for range 2 {
		claimed[claimSlot(t, s, sp).TaskID]++
	}
	demoTask, err := s.CreateTask("demo", NewTask{Title: "d1", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if run := claimSlot(t, s, sp); run.TaskID != demoTask.ID {
		t.Fatalf("demo run = %+v", run)
	}

	spaces, err := s.Spaces()
	if err != nil || len(spaces) != 1 {
		t.Fatal(spaces, err)
	}
	space := spaces[0]
	// C1: every run names its project.
	byProject := map[string]int{}
	for _, r := range space.Running {
		if !r.ProjectKnown || r.ProjectID == "" || r.ProjectName == "" {
			t.Fatalf("run without project: %+v", r)
		}
		want := map[string]string{"demo": "Demo", "other": "Other"}[r.ProjectID]
		if r.ProjectName != want {
			t.Fatalf("run %s project name = %q, want %q", r.TaskID, r.ProjectName, want)
		}
		byProject[r.ProjectID]++
	}
	if byProject["demo"] != 1 || byProject["other"] != 2 {
		t.Fatalf("runs by project = %v", byProject)
	}
	// C3: the space's 3 occupied slots are split, not merged.
	if space.SlotsUsed != 3 || space.RunningByProject["demo"] != 1 || space.RunningByProject["other"] != 2 || space.RunningUnknown != 0 {
		t.Fatalf("space split = used %d byProject %v unknown %d", space.SlotsUsed, space.RunningByProject, space.RunningUnknown)
	}
	if got := space.SlotsFor("demo"); got != (model.SpaceProjectSlots{ProjectID: "demo", Running: 1, OtherProjects: 2}) {
		t.Fatalf("demo slots = %+v", got)
	}
	ps, err := s.ProjectSpaces("other")
	if err != nil || ps[0].ProjectSlots == nil || *ps[0].ProjectSlots != (model.SpaceProjectSlots{ProjectID: "other", Running: 2, OtherProjects: 1}) {
		t.Fatalf("other project spaces = %+v %v", ps, err)
	}

	// C2: demo's status counts and lists only its own run; other's runs show as occupied by others.
	if _, err := s.CreateTask("other", NewTask{Title: "o3", Bot: otherBot}); err != nil {
		t.Fatal(err)
	}
	st, err := s.Status("demo")
	if err != nil {
		t.Fatal(err)
	}
	if st.RunningRuns != 1 || st.QueuedRuns != 0 || len(st.Spaces) != 1 {
		t.Fatalf("demo status running=%d queued=%d spaces=%d", st.RunningRuns, st.QueuedRuns, len(st.Spaces))
	}
	ss := st.Spaces[0]
	if len(ss.Running) != 1 || ss.Running[0].Task != demoTask.ID || ss.Running[0].Project != "demo" {
		t.Fatalf("demo space running = %+v", ss.Running)
	}
	if ss.ProjectSlots.Running != 1 || ss.ProjectSlots.OtherProjects != 2 || len(ss.OtherRuns) != 2 {
		t.Fatalf("demo space split = %+v others %+v", ss.ProjectSlots, ss.OtherRuns)
	}
	if other, err := s.Status("other"); err != nil || other.RunningRuns != 2 || other.QueuedRuns != 1 {
		t.Fatalf("other status = %+v %v", other, err)
	}

	// C4: a run whose task's project is gone is unknown, not counted for any project.
	s.testExec(t, "PRAGMA foreign_keys=OFF")
	s.testExec(t, "UPDATE tasks SET project_id='gone' WHERE id=?", demoTask.ID)
	spaces, err = s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	space = spaces[0]
	if space.RunningUnknown != 1 || space.RunningByProject["demo"] != 0 || space.RunningByProject["gone"] != 0 {
		t.Fatalf("unknown split = byProject %v unknown %d", space.RunningByProject, space.RunningUnknown)
	}
	for _, r := range space.Running {
		if r.TaskID == demoTask.ID && (r.ProjectKnown || r.ProjectName != model.UnknownProject) {
			t.Fatalf("unknown run = %+v", r)
		}
	}
	if got := space.SlotsFor("demo"); got.Running != 0 || got.Unknown != 1 || got.OtherProjects != 2 {
		t.Fatalf("demo slots with unknown = %+v", got)
	}

	// C4: a running run whose task row is missing is still listed, with an unknown project.
	s.testExec(t, "DELETE FROM tasks WHERE id=?", demoTask.ID)
	spaces, err = s.Spaces()
	if err != nil {
		t.Fatal(err)
	}
	space = spaces[0]
	found := false
	for _, r := range space.Running {
		if r.TaskID == demoTask.ID {
			found = true
			if r.ProjectKnown || r.ProjectID != "" || r.ProjectName != model.UnknownProject {
				t.Fatalf("run of missing task = %+v", r)
			}
		}
	}
	if !found || space.RunningUnknown != 1 || space.RunningByProject["other"] != 2 {
		t.Fatalf("missing task run: found=%v byProject %v unknown %d running %+v", found, space.RunningByProject, space.RunningUnknown, space.Running)
	}
	if st, err := s.Status("demo"); err != nil || st.RunningRuns != 0 || st.Spaces[0].ProjectSlots.Unknown != 1 {
		t.Fatalf("demo status with missing task = %+v %v", st, err)
	}
}
