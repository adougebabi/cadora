package pm

import (
	"strings"
	"testing"

	"cadora/internal/provider"
)

const sampleRecipe = `setup:
  - cd web && pnpm install --frozen-lockfile
services:
  - name: preview
    start: pnpm preview --port {{port}}
checks:
  - id: go-vet
    run: go vet ./...
  - id: preview-loads
    http: { url: /, contains: ['<div id="root">'] }
`

// The recipe a space synced reaches PM's stable prefix: what is installed, where HTTP checks land, which
// project-wide checks run anyway. Without one PM is told HTTP checks have nothing to hit.
func TestRecipeReachesPMContext(t *testing.T) {
	st, sp := opsSetup(t)
	a := New(st, provider.Mock{})
	st.PostUserMessage("pm:demo", "加个导出接口", "")
	if !strings.Contains(buildContext(t, a)[1].Content, "项目还没有验收配方") {
		t.Fatal("no-recipe note missing")
	}
	if err := st.SaveKnowledge(sp, "demo", "abc", map[string]string{}, false); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRecipe(sp, "demo", sampleRecipe); err != nil {
		t.Fatal(err)
	}
	ctx := buildContext(t, a)[1].Content
	for _, want := range []string{"## 验收环境", "pnpm install --frozen-lockfile", "检查前会启动服务：preview", "BASE_URL", "go-vet（go vet ./...）", "preview-loads（GET /）", "未验证"} {
		if !strings.Contains(ctx, want) {
			t.Fatalf("context misses %q:\n%s", want, ctx)
		}
	}
	// An unchanged sync keeps it; a sync without a recipe drops it.
	st.SaveKnowledge(sp, "demo", "abc", nil, true)
	if !strings.Contains(buildContext(t, a)[1].Content, "检查前会启动服务") {
		t.Fatal("recipe lost on an unchanged sync")
	}
	st.SaveRecipe(sp, "demo", "")
	if !strings.Contains(buildContext(t, a)[1].Content, "项目还没有验收配方") {
		t.Fatal("recipe kept after it was removed")
	}
}

// A recipe with several services: PM is told each one's own address.
func TestRecipeBriefNamesEveryServicePort(t *testing.T) {
	got := recipeBrief("services:\n  - name: preview\n    start: x\n  - name: api\n    start: y\n")
	if !strings.Contains(got, "{{port:api}}") || !strings.Contains(got, "$BASE_URL_API") {
		t.Fatalf("brief:\n%s", got)
	}
}
