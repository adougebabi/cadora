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

func TestRepoVerifyRecipeHasPreviewService(t *testing.T) {
	raw, err := os.ReadFile("../../.cadora/recipes/verify.yaml")
	if err != nil {
		t.Fatalf("read .cadora/recipes/verify.yaml: %v", err)
	}
	var r Recipe
	if err := yaml.Unmarshal(raw, &r); err != nil {
		t.Fatalf("parse .cadora/recipes/verify.yaml: %v", err)
	}
	if !recipeHasPreviewService(raw) {
		t.Fatal(".cadora/recipes/verify.yaml must report PreviewService=true")
	}
	sv, ok := previewService(&r)
	if !ok || sv.Name != "preview" {
		t.Fatalf("previewService = %+v, ok=%v; want name=preview", sv, ok)
	}
	if len(r.Setup) == 0 {
		t.Fatal(".cadora/recipes/verify.yaml should define setup steps")
	}
}
