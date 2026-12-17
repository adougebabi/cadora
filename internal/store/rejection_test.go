package store_test

import (
	"bytes"
	"image"
	"image/png"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func pngBytes(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// A dev task sent back with notes: the next run gets every point numbered, where it is and its kind, the
// attached image as a file, and the points that were not about a criterion as criteria of their own; a
// point on a criterion reopens it. The retrospective counts the notes by kind and quotes them once.
func TestRejectTaskWithNotes(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "设置页", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应只有一个滚动条"}}})
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	img, err := s.AddImage("group:demo", "a.png", pngBytes(t))
	if err != nil {
		t.Fatal(err)
	}

	if _, err := s.RejectTask(task.ID, "me", nil); err == nil {
		t.Fatal("a rejection needs at least one note")
	}
	if _, err := s.RejectTask(task.ID, "me", []store.RejectNote{{Category: "visual", Text: "x", Anchor: &store.RejectAnchor{Kind: "criterion", Ref: "C9"}}}); err == nil {
		t.Fatal("a note on a criterion the task does not have must be refused")
	}
	got, err := s.RejectTask(task.ID, "me", []store.RejectNote{
		{Category: "visual", Text: "右上角按钮离边太近", Anchor: &store.RejectAnchor{Kind: "page", Ref: "/settings", Region: &store.RejectRegion{X: 0.8, Y: 0, W: 0.2, H: 0.1}}, Images: []string{img.ID}},
		{Category: "regression", Text: "手机端还是两个滚动条", Anchor: &store.RejectAnchor{Kind: "criterion", Ref: "C1"}},
		{Text: "顺手把标题改成「设置」"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "ready" || len(got.Criteria) != 3 || got.Criteria[1].ID != "R1.1" || got.Criteria[1].Source != "rejection" || got.Criteria[2].ID != "R1.3" {
		t.Fatalf("task after rejection: %s %+v", got.State, got.Criteria)
	}
	// The regression he caught (on C1) is kept from now on: a test will guard it. The others are not.
	if !got.Criteria[0].Keep || got.Criteria[1].Keep || got.Criteria[2].Keep {
		t.Fatalf("keep after rejection: %+v", got.Criteria)
	}
	if !strings.Contains(got.Criteria[1].Text, "第 1 次打回·视觉") {
		t.Fatalf("criterion text: %q", got.Criteria[1].Text)
	}

	dev, err := s.NextRun(sp)
	if err != nil || dev == nil || dev.Kind != "dev" {
		t.Fatalf("rework run: %v %+v", err, dev)
	}
	for _, want := range []string{"一共 3 条意见", "1.【视觉】页面 /settings 上（圈出的区域：横向 80%–100%，纵向 0%–10%）：右上角按钮离边太近",
		"2.【回归】针对验收标准 C1「当打开设置页时，应只有一个滚动条」：手机端还是两个滚动条", "3.【其他】顺手把标题改成「设置」",
		"{{file:feedback/" + img.ID + ".png}}", "逐条写"} {
		if !strings.Contains(dev.Brief, want) {
			t.Errorf("brief misses %q:\n%s", want, dev.Brief)
		}
	}
	var file bool
	for _, f := range dev.Files {
		file = file || f.Path == "feedback/"+img.ID+".png" && f.ArtifactID == img.ID
	}
	if !file {
		t.Errorf("note image not attached: %+v", dev.Files)
	}

	rs, err := s.Rejections(task.ID)
	if err != nil || len(rs) != 1 || rs[0].Round != 1 || rs[0].By != "me" || len(rs[0].Notes) != 3 {
		t.Fatalf("rejections: %v %+v", err, rs)
	}
	if n := rs[0].Notes[0]; n.Category != "visual" || n.Anchor == nil || n.Anchor.Region == nil || n.Anchor.Region.X != 0.8 || n.Criterion != "R1.1" || len(n.Images) != 1 {
		t.Fatalf("first note: %+v", n)
	}
	if n := rs[0].Notes[1]; n.Criterion != "C1" || n.Anchor.Kind != "criterion" {
		t.Fatalf("second note: %+v", n)
	}

	d, err := s.Retro("demo", 0, 1<<62)
	if err != nil {
		t.Fatal(err)
	}
	if d.RejectKinds["visual"] != 1 || d.RejectKinds["regression"] != 1 || d.RejectKinds["other"] != 1 || d.Totals.ByPerson != 1 {
		t.Fatalf("retro kinds %+v byPerson %d", d.RejectKinds, d.Totals.ByPerson)
	}
	var quoted []string
	for _, i := range d.Issues {
		quoted = append(quoted, i.Feedback...)
	}
	if len(quoted) != 1 || !strings.Contains(quoted[0], "【视觉】右上角按钮离边太近；【回归】手机端还是两个滚动条") {
		t.Fatalf("retro quotes: %q", quoted)
	}
}
