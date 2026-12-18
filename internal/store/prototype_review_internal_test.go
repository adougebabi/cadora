package store

import (
	"strings"
	"testing"
)

// PM records what it made of a prototype; he can send it back with those notes in one click, as PM's.
func TestPrototypeReview(t *testing.T) {
	s, _, _, _ := patrolSetup(t, true, 0)
	task, err := s.CreateTask("demo", NewTask{Title: "设计：收藏页", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReviewPrototype(task.ID, "back", "建议打回", []RejectNote{{Category: RejectVisual, Text: "x"}}); err == nil {
		t.Fatal("no prototype waiting: refused")
	}
	s.db.Exec("UPDATE tasks SET kind='design', state='awaiting_approval', prototype_id='P-9' WHERE id=?", task.ID)
	if _, err := s.RejectWithPMReview(task.ID); err == nil {
		t.Fatal("no review yet: refused")
	}
	if _, err := s.ReviewPrototype(task.ID, "maybe", "x", nil); err == nil {
		t.Fatal("unknown verdict accepted")
	}
	r, err := s.ReviewPrototype(task.ID, "back", "建议打回：暗色下图标对比度太低，缺 768 截图", []RejectNote{
		{Category: RejectVisual, Text: "暗色下图标对比度太低"},
		{Category: RejectProcess, Text: "缺 768 宽度截图"},
	})
	if err != nil || r.Verdict != "back" || len(r.Notes) != 2 {
		t.Fatalf("review: %+v %v", r, err)
	}
	p, err := s.Prototype("P-9")
	if err != nil || p.PMReview == nil || p.PMReview.Summary != "建议打回：暗色下图标对比度太低，缺 768 截图" || len(p.PMReview.Notes) != 2 {
		t.Fatalf("prototype: %+v %v", p, err)
	}
	got, err := s.RejectWithPMReview(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "ready" || !strings.HasPrefix(got.LastReport, "PM 看过这版原型后打回了，一共 2 条意见") {
		t.Fatalf("after send-back: %s %q", got.State, got.LastReport)
	}
	if rs, _ := s.Rejections(task.ID); len(rs) != 1 || rs[0].By != RejectByPM {
		t.Fatalf("recorded as PM's: %+v", rs)
	}
}
