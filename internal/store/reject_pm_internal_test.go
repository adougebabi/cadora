package store

import (
	"strings"
	"testing"
)

// A send-back PM makes after he agreed reaches the bot like his own, but it is PM's catch: the retro does
// not count it as his, and it does not revoke a trusted category.
func TestRejectTaskByPM(t *testing.T) {
	s, _, _, _ := patrolSetup(t, true, 0)
	task, err := s.CreateTask("demo", NewTask{Title: "看板标题", Bot: "demo-dev-1", Size: "small", Labels: []string{"bug"}})
	if err != nil {
		t.Fatal(err)
	}
	s.db.Exec("UPDATE tasks SET state='awaiting_merge' WHERE id=?", task.ID)
	s.db.Exec(`UPDATE projects SET settings=json_set(settings,'$.trustedCategories',json('["bug/small"]')) WHERE id='demo'`)
	got, err := s.RejectTaskByPM(task.ID, []RejectNote{
		{Category: RejectVisual, Text: "手机看板标题被挤成三个字，要能换行"},
		{Category: RejectProcess, Text: "缺 768 宽度截图"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "ready" || !strings.HasPrefix(got.LastReport, "PM 看过这次改动后打回了，一共 2 条意见") || !strings.Contains(got.LastReport, "2.【流程】缺 768 宽度截图") {
		t.Fatalf("after PM send-back: %s %q", got.State, got.LastReport)
	}
	if rs, _ := s.Rejections(task.ID); len(rs) != 1 || rs[0].By != RejectByPM {
		t.Fatalf("rejections: %+v", rs)
	}
	d, err := s.Retro("demo", 0, 1<<62)
	if err != nil {
		t.Fatal(err)
	}
	if d.Totals.ByPerson != 0 || len(d.RejectKinds) != 0 {
		t.Fatalf("PM's send-back counted as his: byPerson=%d kinds=%v", d.Totals.ByPerson, d.RejectKinds)
	}
	if p, _ := s.Project("demo"); len(p.Settings.TrustedCategories) != 1 {
		t.Fatalf("PM's send-back revoked trust: %+v", p.Settings.TrustedCategories)
	}
}
