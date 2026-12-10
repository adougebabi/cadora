package space

import (
	"os"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestExampleRecipeParses(t *testing.T) {
	raw, _ := os.ReadFile("../../docs/examples/companion-chat-verify.yaml")
	var r Recipe
	if err := yaml.Unmarshal(raw, &r); err != nil {
		t.Fatal(err)
	}
	if len(r.Checks) != 4 || len(r.Services) != 1 || len(r.PreMerge) != 2 || r.Checks[3].HTTP == nil || r.Checks[3].HTTP.Has[0] != `<div id="app">` {
		t.Fatalf("%+v", r)
	}
}
