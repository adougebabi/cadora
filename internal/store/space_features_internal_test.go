package store

import (
	"encoding/json"
	"testing"
)

// A space whose program does not support code-mode design (an older one) is not given code-mode design
// runs: it would make a prototype and throw the bot's code away. Once it reports the feature, it is.
func TestCodeDesignWaitsForAnUpToDateSpace(t *testing.T) {
	s, sp := schedSetup(t)
	settings, _ := json.Marshal(map[string]string{"designMode": "code"})
	if _, err := s.SaveSettings("demo", settings); err != nil {
		t.Fatal(err)
	}
	_, design := designTask(t, s, "整体框架", "布局改版")
	old := Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}}
	if _, err := s.Hello(sp, "v1", old, nil); err != nil {
		t.Fatal(err)
	}
	if spec, err := s.NextRun(sp); err != nil || spec != nil {
		t.Fatalf("an old space got a run: %+v %v", spec, err)
	}
	old.Features = []string{FeatureDesignCode}
	if _, err := s.Hello(sp, "v2", old, nil); err != nil {
		t.Fatal(err)
	}
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != design || spec.DesignMode != "code" {
		t.Fatalf("up-to-date space: %+v %v", spec, err)
	}
}
