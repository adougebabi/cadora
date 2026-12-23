package api_test

import (
	"testing"

	"cadora/internal/store"
)

// cadora: T-744 C1
// cadora: T-744 C3
// GET /api/v1/spaces: each running entry carries its project (id and name), and with ?project= each space
// splits its occupied worker slots into this project's runs and other projects' runs.
func TestSpacesProjectSlotsHTTP(t *testing.T) {
	c := queueClient(t)
	code, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := c.store.JoinSpace(code, "VPS", 3, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"demo", "other"} {
		if err := c.store.AssignSpace(p, sp); err != nil {
			t.Fatal(err)
		}
	}
	bots, err := c.store.Bots("other")
	if err != nil {
		t.Fatal(err)
	}
	otherBot := ""
	for _, b := range bots {
		if b.Role == "dev" {
			otherBot = b.ID
		}
	}
	if _, err := c.store.CreateTask("other", store.NewTask{Title: "o1", Bot: otherBot}); err != nil {
		t.Fatal(err)
	}
	if run, err := c.store.NextRun(sp); err != nil || run == nil {
		t.Fatalf("other run: %+v %v", run, err)
	}

	status, _, list := c.do("GET", "/api/v1/spaces?project=demo", "")
	if status != 200 || len(list) != 1 {
		t.Fatalf("GET /api/v1/spaces = %d %v", status, list)
	}
	got := list[0].(map[string]any)
	running := got["running"].([]any)
	if len(running) != 1 {
		t.Fatalf("running = %v", running)
	}
	r := running[0].(map[string]any)
	if r["projectId"] != "other" || r["projectName"] != "Other" || r["projectKnown"] != true {
		t.Fatalf("run project = %#v", r)
	}
	if by := got["runningByProject"].(map[string]any); by["other"] != 1.0 || by["demo"] != nil || got["runningUnknown"] != 0.0 {
		t.Fatalf("runningByProject = %#v unknown %#v", got["runningByProject"], got["runningUnknown"])
	}
	ps, ok := got["projectSlots"].(map[string]any)
	if !ok || ps["projectId"] != "demo" || ps["running"] != 0.0 || ps["otherProjects"] != 1.0 || ps["unknown"] != 0.0 {
		t.Fatalf("projectSlots = %#v", got["projectSlots"])
	}
}
