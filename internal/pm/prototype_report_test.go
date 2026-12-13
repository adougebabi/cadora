package pm

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// A new prototype is reported to the conversation the request came from (the original request, even when
// the tasks were built from an agreed draft), once per version, with a note asking PM to review it first.
func TestNewPrototypeIsReportedForReview(t *testing.T) {
	st, sp := opsSetup(t)
	req, _ := st.PostUserMessage("pm:demo", "手机版返工，先出原型给我确认", "")
	tl := toolset(st, "demo", req.ID)
	tl.conv = "pm:demo"
	if out := call(t, tl, "propose_tasks", map[string]any{"summary": "先出原型再开发", "tasks": []map[string]any{
		{"title": "手机版返工", "criteria": []string{"当屏幕 390px 宽时，应和效果图一致"}, "design": true},
	}}); out["error"] != nil {
		t.Fatalf("propose: %v", out)
	}
	click, _ := st.PostUserMessage("pm:demo", "我选「按这个建」", "")
	tl2 := toolset(st, "demo", click.ID)
	tl2.conv = "pm:demo"
	if out, _ := tl2.run("confirm_draft", "{}"); strings.Contains(out, `"error"`) {
		t.Fatalf("confirm: %s", out)
	}
	spec, err := st.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "design" {
		t.Fatalf("design run: %+v %v", spec, err)
	}
	html, _ := st.AddArtifact(sp, spec.RunID, "index.html", []byte("<html></html>"))
	shot, _ := st.AddArtifact(sp, spec.RunID, "home-375.png", tinyPNG)
	if err := st.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "succeeded", Summary: "第一版", PrototypeArtifact: html,
		Screenshots: []model.Screenshot{{Name: "home", Viewport: 375, ArtifactID: shot}}}); err != nil {
		t.Fatal(err)
	}
	reps, err := st.PendingReports()
	if err != nil {
		t.Fatal(err)
	}
	var rep *store.Report
	for i := range reps {
		if strings.HasPrefix(reps[i].Key, "prototype:") {
			rep = &reps[i]
		}
	}
	if rep == nil || rep.Conversation != "pm:demo" || rep.MessageID != req.ID {
		t.Fatalf("prototype report = %+v (all: %+v)", rep, reps)
	}
	a := New(st, provider.Mock{})
	note, err := a.reportNote(rep)
	if err != nil || !strings.Contains(note, "view_prototype") || !strings.Contains(note, "手机版返工，先出原型给我确认") {
		t.Fatalf("note = %q, %v", note, err)
	}
	st.MarkReported(rep.TaskID, rep.Key)
	again, _ := st.PendingReports()
	for _, r := range again {
		if strings.HasPrefix(r.Key, "prototype:") {
			t.Fatalf("the same prototype was reported twice: %+v", r)
		}
	}
}
