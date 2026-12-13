package pm

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// view_prototype hands the model the prototype's screenshots and the person's mockups as pictures (in a
// user-role message after the step), and the dev task waiting for the design finds the same prototype.
func TestViewPrototypeShowsScreenshotsAndMockups(t *testing.T) {
	st, sp := opsSetup(t)
	ref, _ := st.AddImage("pm:demo", "效果图.png", tinyPNG)
	m, _ := st.PostUserMessageWithImages("pm:demo", "按这张图改手机版", "", []string{ref.ID})
	tl := toolset(st, "demo", m.ID)
	tl.confirmed = true
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "手机版返工", "criteria": []string{"当屏幕 390px 宽时，应和效果图一致"}, "design": true},
	}})
	if res["error"] != nil {
		t.Fatalf("create_tasks: %v", res)
	}
	spec, err := st.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "design" {
		t.Fatalf("design run: %+v %v", spec, err)
	}
	shot, err := st.AddArtifact(sp, spec.RunID, "home-375.png", tinyPNG)
	if err != nil {
		t.Fatal(err)
	}
	html, err := st.AddArtifact(sp, spec.RunID, "index.html", []byte("<html></html>"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "succeeded", Summary: "第一版", PrototypeArtifact: html,
		Screenshots: []model.Screenshot{{Name: "home", Viewport: 375, ArtifactID: shot}}}); err != nil {
		t.Fatal(err)
	}
	tasks, _ := st.Tasks("demo")
	var dev string
	for _, x := range tasks {
		if x.Kind == "dev" {
			dev = x.ID
		}
	}

	tl.vision = true
	out := call(t, tl, "view_prototype", map[string]any{"task_id": dev})
	if out["error"] != nil || out["version"] != float64(1) {
		t.Fatalf("view_prototype: %v", out)
	}
	look := tl.takeLooks()
	if look == nil || look.Role != "user" || len(look.Images) != 2 || !strings.HasPrefix(look.Images[0], "data:image/png;base64,") {
		t.Fatalf("pictures for the model = %+v", look)
	}
	if !strings.Contains(look.Content, "第 1 版原型") || !strings.Contains(look.Content, "参考图") {
		t.Fatalf("picture labels = %q", look.Content)
	}
	if tl.takeLooks() != nil {
		t.Fatal("pictures must be sent once")
	}

	// A model that cannot see pictures gets the notes and is told why it has no pictures.
	tl.vision = false
	blind := call(t, tl, "view_prototype", map[string]any{"task_id": dev})
	if v, _ := blind["vision"].(string); !strings.Contains(v, "看不了图") || tl.takeLooks() != nil {
		t.Fatalf("blind view = %v", blind)
	}
}

// Earlier images come back by id; ids from elsewhere are refused.
func TestViewImagesByID(t *testing.T) {
	st, _ := opsSetup(t)
	img, _ := st.AddImage("pm:demo", "旧图.png", tinyPNG)
	tl := toolset(st, "demo", "")
	tl.vision = true
	if out := call(t, tl, "view_images", map[string]any{"ids": []string{img.ID}}); out["error"] != nil {
		t.Fatalf("view_images: %v", out)
	}
	if look := tl.takeLooks(); look == nil || len(look.Images) != 1 {
		t.Fatalf("look = %+v", look)
	}
	if out := call(t, tl, "view_images", map[string]any{"ids": []string{"I-999"}}); out["error"] == nil {
		t.Fatalf("unknown image accepted: %v", out)
	}
}
