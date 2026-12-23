package store

import (
	"strings"
	"testing"
)

// PM hands a task whose verification keeps stopping back to its dev bot: the next run is development, with
// PM's note as the report, and the verification that was queued is dropped (T-724 kept re-verifying).
func TestHandBackToDev(t *testing.T) {
	s, _, _, _ := patrolSetup(t, true, 0)
	task, err := s.CreateTask("demo", NewTask{Title: "群聊方案卡", Bot: "demo-dev-1", Size: "small"})
	if err != nil {
		t.Fatal(err)
	}
	s.db.Exec("UPDATE tasks SET state='parked', last_report='检查 c1 未通过：找不到 todo 泳道的任务卡' WHERE id=?", task.ID)
	s.db.Exec(`INSERT INTO runs(id,task_id,kind,bot_id,state,attempt,created) VALUES('R-q',?,'verify','demo-verify','queued',1,1)`, task.ID)

	if _, err := s.HandBackToDev(task.ID, "  "); err == nil {
		t.Fatal("a hand-back without a note must be refused")
	}
	got, err := s.HandBackToDev(task.ID, "在 web/src/mock 里造出 todo 泳道的任务卡\n脚本改成断言新增行为")
	if err != nil {
		t.Fatal(err)
	}
	if got.State != "ready" || got.ReworkCount != 1 {
		t.Fatalf("after hand-back: state=%s rework=%d", got.State, got.ReworkCount)
	}
	if !strings.HasPrefix(got.LastReport, "PM 交回开发：\n在 web/src/mock") || !strings.Contains(got.LastReport, "上一次的情况：\n检查 c1 未通过") {
		t.Fatalf("report: %q", got.LastReport)
	}
	var kind, bot string
	s.db.QueryRow("SELECT kind, bot_id FROM runs WHERE task_id=? AND state='queued'", task.ID).Scan(&kind, &bot)
	if kind != "dev" || bot != "demo-dev-1" {
		t.Fatalf("queued run: kind=%q bot=%q, want dev for demo-dev-1", kind, bot)
	}
	var note string
	s.db.QueryRow(`SELECT json_extract(body,'$.note') FROM messages WHERE kind='dispatch' ORDER BY rowid DESC LIMIT 1`).Scan(&note)
	if !strings.HasPrefix(note, "PM 交回开发（第 1 次）：在 web/src/mock") {
		t.Fatalf("dispatch note: %q", note)
	}
	if rs, _ := s.Rejections(task.ID); len(rs) != 0 {
		t.Fatalf("a hand-back is not a rejection: %+v", rs)
	}

	// A task that is still being developed has nothing to hand back.
	if _, err := s.HandBackToDev(task.ID, "再改一下"); err == nil {
		t.Fatal("hand-back of a ready task must be refused")
	}
}
