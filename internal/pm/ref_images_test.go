package pm

import (
	"strings"
	"testing"
)

var tinyPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x02\x00\x00\x00\x02\x08\x02\x00\x00\x00")

// The mockups the person sent PM reach the design bot: the tasks carry the images, and the design run
// gets them as files with a brief section pointing at them.
func TestDesignRunGetsTheReferenceImages(t *testing.T) {
	st, sp := opsSetup(t)
	a, err := st.AddImage("pm:demo", "侧栏.png", tinyPNG)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := st.AddImage("pm:demo", "看板 v2.png", tinyPNG)
	m, err := st.PostUserMessageWithImages("pm:demo", "按这两张图改版", "", []string{a.ID, b.ID})
	if err != nil {
		t.Fatal(err)
	}
	if got := chatText(*m); !strings.Contains(got, a.ID) || !strings.Contains(got, b.ID) {
		t.Fatalf("PM does not see the image numbers: %q", got)
	}
	tl := toolset(st, "demo", m.ID)
	tl.confirmed = true // the create_tasks internals, as run for a draft he agreed to
	res := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "整体框架改版", "criteria": []string{"当打开首页时，应和参考图一致"}, "design": true},
	}})
	if res["error"] != nil {
		t.Fatalf("create_tasks: %v", res)
	}
	spec, err := st.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "design" {
		t.Fatalf("design run: %+v %v", spec, err)
	}
	var paths []string
	for _, f := range spec.Files {
		if strings.HasPrefix(f.Path, "refs/") {
			paths = append(paths, f.Path)
		}
	}
	if len(paths) != 2 || paths[0] != "refs/1-"+a.ID+".png" || paths[1] != "refs/2-"+b.ID+".png" {
		t.Fatalf("run files = %+v", spec.Files)
	}
	if !strings.Contains(spec.Brief, "## 参考图") || !strings.Contains(spec.Brief, "{{file:"+paths[0]+"}}") {
		t.Fatalf("brief has no reference section:\n%s", spec.Brief)
	}

	// PM may say a task has nothing to do with the images; unknown image numbers are refused.
	none := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "接口加分页", "criteria": []string{"当请求第二页时，应返回第二页"}, "images": []string{}},
	}})
	if none["error"] != nil {
		t.Fatalf("create_tasks without images: %v", none)
	}
	bad := call(t, tl, "create_tasks", map[string]any{"tasks": []map[string]any{
		{"title": "别的事", "criteria": []string{"当……时，应……"}, "images": []string{"I-999"}},
	}})
	if bad["error"] == nil {
		t.Fatalf("an unknown image was accepted: %v", bad)
	}
}
