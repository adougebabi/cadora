package pm

import (
	"testing"
)

// Every turn leaves its timing on the progress card: how long he waited, how long the turn took, how much of
// it was the model and the tools, how many steps and messages.
func TestTurnTimingIsKept(t *testing.T) {
	st, a := helperSetup(t, &scripted{name: "m", reply: "好的"}, nil)
	m, _ := st.PostUserMessage("pm:demo", "进度怎么样", "")
	a.Handle(m)
	a.Wait()
	msgs, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var timing map[string]any
	for _, x := range msgs {
		if x.Kind == "progress" {
			timing, _ = x.Body["timing"].(map[string]any)
		}
	}
	if timing == nil {
		t.Fatal("no timing on the progress card")
	}
	for _, k := range []string{"waitMs", "turnMs", "modelMs", "toolMs", "steps", "messages", "tools"} {
		if _, ok := timing[k]; !ok {
			t.Errorf("timing lacks %s: %v", k, timing)
		}
	}
	if steps, _ := timing["steps"].(float64); steps != 1 {
		t.Errorf("steps = %v, want 1", timing["steps"])
	}
}
