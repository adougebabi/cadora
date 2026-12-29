package store

import "testing"

func TestParentActivityFollowsChildren(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("cadora", "Cadora", "https://example.com/r.git", "dev"); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, `INSERT INTO tasks(id,project_id,kind,title,state,parent_id,updated) VALUES
		('T-836','cadora','parent','Feedback authorization','triage','',1),
		('T-838','cadora','dev','Device flow client','ready','T-836',1),
		('T-844','cadora','dev','Issue creation','triage','T-836',1),
		('T-846','cadora','dev','Standalone','ready','',1),
		('T-847','cadora','parent','Empty container','triage','',1)`)

	for _, step := range []struct{ first, second, state, activity string }{
		{"ready", "triage", "triage", "queued"},
		{"integrating", "developing", "triage", "running"},
		{"verifying", "ready", "triage", "running"},
		{"developing", "ready", "triage", "running"},
		{"awaiting_merge", "ready", "triage", ""},
		{"ready", "ready", "triage", "queued"},
		{"done", "done", "done", ""},
	} {
		s.testExec(t, "UPDATE tasks SET state=? WHERE id='T-838'", step.first)
		s.testExec(t, "UPDATE tasks SET state=? WHERE id='T-844'", step.second)
		tasks, err := s.Tasks("cadora")
		if err != nil {
			t.Fatal(err)
		}
		want := map[string][2]string{
			"T-836": {step.state, step.activity}, "T-838": {step.first, ""},
			"T-844": {step.second, ""}, "T-846": {"ready", ""}, "T-847": {"triage", ""},
		}
		if len(tasks) != len(want) {
			t.Fatalf("got %d tasks, want %d", len(tasks), len(want))
		}
		for _, task := range tasks {
			expected, ok := want[task.ID]
			if got := [2]string{task.State, task.ParentActivity}; !ok || got != expected {
				t.Fatalf("%s list state/activity = %q, want %q", task.ID, got, expected)
			}
			detail, err := s.Task(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			if got := [2]string{detail.State, detail.ParentActivity}; got != expected {
				t.Fatalf("%s detail state/activity = %q, want %q", task.ID, got, expected)
			}
		}
	}
}
