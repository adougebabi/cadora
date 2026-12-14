package engine

import (
	"strings"
	"testing"
)

// The bot's tier effort reaches the CLI: Claude's --effort, Codex's model_reasoning_effort, a custom
// engine's {effort} and $TASK_EFFORT. No effort: nothing is added.
func TestEffortReachesTheCLI(t *testing.T) {
	if a := strings.Join(Claude{}.Args(Invocation{Prompt: "p", Model: "opus", Effort: "high"}), " "); !strings.Contains(a, "--model opus") || !strings.Contains(a, "--effort high") {
		t.Fatalf("claude args: %s", a)
	}
	if a := strings.Join(Claude{}.Args(Invocation{Prompt: "p"}), " "); strings.Contains(a, "--effort") {
		t.Fatalf("no effort, no flag: %s", a)
	}
	if a := strings.Join(Codex{}.Args(Invocation{Prompt: "p", Effort: "low"}), " "); !strings.Contains(a, `model_reasoning_effort="low"`) {
		t.Fatalf("codex args: %s", a)
	}
	c := Custom{Def: CustomDef{Key: "x", Command: "run --effort {effort} --model {model}"}}
	if got := c.ExpandEffort("p", "/f", "m1", "max"); got != "run --effort 'max' --model 'm1'" {
		t.Fatalf("custom: %s", got)
	}
	if info, _ := EngineInfo("claude"); len(info.Efforts) == 0 || info.Efforts[0] != "low" {
		t.Fatalf("claude efforts: %+v", info)
	}
	if info, ok := EngineInfo("opencode"); !ok || len(info.Efforts) != 0 {
		t.Fatalf("opencode has no effort setting: %+v", info)
	}
}
