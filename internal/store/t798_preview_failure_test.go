package store_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

// cadora: T-798 C3
func TestT798PreviewFailureShownOnTask(t *testing.T) {
	s, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.CreateProject("demo", "Demo", "file:///repo.git", "main")
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"designMode":"code"}`)); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "mac", 2, nil, store.Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{store.FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	dev, err := s.CreateTask("demo", store.NewTask{Title: "新设置页", Brief: "调整布局", Bot: "demo-dev-1", Design: true})
	if err != nil {
		t.Fatal(err)
	}
	designID := dev.Deps[0]
	// Longer than a run summary may be; the error's words must not pass for an environment failure.
	command := "sh scripts/preview.sh " + strings.Repeat("--flag ", 80) + "--port 4123"
	const failure = "sh: 1: vite: not found"
	for round := range 2 { // quick failures of the preview must not pause the engine
		spec, err := s.NextRun(sp)
		if err != nil || spec == nil {
			t.Fatalf("round %d: NextRun = %+v, err=%v", round, spec, err)
		}
		if round > 0 && (!strings.Contains(spec.Brief, command) || !strings.Contains(spec.Brief, failure)) {
			t.Errorf("the next run's brief lacks the failure:\n%s", spec.Brief)
		}
		// Through JSON, as a space sends it, so this file also builds against the code before T-798.
		var res store.RunResult
		raw, _ := json.Marshal(map[string]any{"outcome": "failed", "summary": "服务 preview 启动后提前退出",
			"previewFailure": map[string]string{"command": command, "error": failure}})
		if err := json.Unmarshal(raw, &res); err != nil {
			t.Fatal(err)
		}
		if err := s.FinishRun(sp, spec.RunID, res); err != nil {
			t.Fatal(err)
		}
		runs, _ := s.Runs(designID)
		i := 0
		for i < len(runs) && runs[i].ID != spec.RunID {
			i++
		}
		if i == len(runs) || runs[i].State != "failed" || !strings.Contains(runs[i].Summary, command) || !strings.Contains(runs[i].Summary, failure) {
			t.Fatalf("round %d: run details lack the command or the error: %+v", round, runs)
		}
		if task, _ := s.Task(designID); task.ReworkCount != round+1 {
			t.Fatalf("round %d: reworkCount = %d", round, task.ReworkCount)
		}
	}
}
