package provider

import "testing"

// A request's effort counts only while the instance leaves thinking off and the model has the level.
func TestRequestEffort(t *testing.T) {
	for _, c := range []struct{ model, instance, want, effort string }{
		{"claude-haiku-5-5", "", "high", "high"},
		{"claude-haiku-5-5", EffortOff, "medium", "medium"},
		{"claude-haiku-5-5", "low", "high", "low"},
		{"claude-haiku-5-5", EffortAuto, "high", EffortAuto},
		{"claude-haiku-5-5", EffortOff, "", EffortOff},
		{"some-unknown-model", EffortOff, "high", EffortOff},
	} {
		if got := effortFor(c.model, c.instance, Request{Effort: c.want, DisableThinking: true}); got != c.effort {
			t.Errorf("%s on %q asking %q runs at %q, want %q", c.model, c.instance, c.want, got, c.effort)
		}
	}
}
