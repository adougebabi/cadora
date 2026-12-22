package engine

import (
	"slices"
	"strings"
	"testing"
)

// cadora: T-663 C3
func TestClaudeEngineArgsExplicitlyAllowBash(t *testing.T) {
	args := Claude{}.Args(Invocation{Prompt: "Run pwd"})
	i := slices.Index(args, "--allowedTools")
	if i < 0 || i+1 >= len(args) || !slices.Contains(strings.Split(args[i+1], ","), "Bash") {
		t.Fatalf("Claude Code must explicitly allow Bash: %q", args)
	}
}
