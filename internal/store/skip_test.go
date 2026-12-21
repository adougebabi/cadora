package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func parkedVerification(t *testing.T) (*Store, string) {
	t.Helper()
	s, sp := schedSetup(t, "medium")
	dev, err := s.NextRun(sp)
	if err != nil || dev == nil {
		t.Fatalf("dev: %v %+v", err, dev)
	}
	if err := s.FinishRun(sp, dev.RunID, RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234"}); err != nil {
		t.Fatal(err)
	}
	verify, err := s.NextRun(sp)
	if err != nil || verify == nil || verify.Kind != "verify" {
		t.Fatalf("verify: %v %+v", err, verify)
	}
	if err := s.FinishRun(sp, verify.RunID, RunResult{Outcome: "failed", Summary: "环境启动失败"}); err != nil {
		t.Fatal(err)
	}
	ds, err := s.Decisions("open")
	if err != nil || len(ds) != 1 || ds[0].Kind != "verify_failed" {
		t.Fatalf("decision: %v %+v", err, ds)
	}
	return s, ds[0].ID
}

func TestSkipParkedVerification(t *testing.T) {
	for _, source := range []string{"详情菜单", "决策卡片"} {
		t.Run(source, func(t *testing.T) {
			s, id := parkedVerification(t)
			tasks, err := s.Tasks("demo")
			if err != nil || len(tasks) != 1 || !tasks[0].CanSkip || tasks[0].State != "parked" {
				t.Fatalf("tasks: %v %+v", err, tasks)
			}
			items, err := s.Inbox()
			if err != nil || !strings.Contains(encodeJSON(items), "跳过这一步") {
				t.Fatalf("inbox: %v %+v", err, items)
			}
			msgs, err := s.Messages("pm:demo")
			if err != nil || !strings.Contains(encodeJSON(msgs), "跳过这一步") {
				t.Fatalf("chat: %v %+v", err, msgs)
			}
			if source == "详情菜单" {
				if _, err := s.SkipStep("T-1", "小林"); err != nil {
					t.Fatal(err)
				}
			} else {
				d, _, err := s.DecideWithReplyAs(id, "skip", "小林")
				if err != nil || d.StepSkip == nil || d.StepSkip.Step != "验收" {
					t.Fatalf("decision: %v %+v", err, d)
				}
			}
			task, err := s.Task("T-1")
			if err != nil || task.State != "awaiting_merge" || task.ParkedReason != "" || task.CanSkip || len(task.StepSkips) != 1 {
				t.Fatalf("task: %v %+v", err, task)
			}
			rec := task.StepSkips[0]
			if rec.Step != "验收" || rec.Source != source || rec.By != "小林" || rec.At != s.now() || !strings.Contains(rec.Next, "合并") {
				t.Fatalf("audit: %+v", rec)
			}
			runs, err := s.Runs("T-1")
			if err != nil || len(runs) != 2 || runs[0].State != "failed" || runs[0].StepSkip == nil || *runs[0].StepSkip != rec {
				t.Fatalf("runs: %v %+v", err, runs)
			}
			if _, err := s.TaskAction("T-1", "skip"); err == nil || err.Error() != task.SkipReason || !strings.Contains(err.Error(), "合并") {
				t.Fatalf("stale menu: %v", err)
			}
			if _, err := s.Decide(id, "skip"); err == nil || !strings.Contains(err.Error(), "已处理") {
				t.Fatalf("stale card: %v", err)
			}
			msgs, _ = s.Messages("pm:demo")
			for _, m := range msgs {
				if m.Kind == "decision" && m.Body["resolved"] != true {
					t.Fatalf("unresolved: %+v", m)
				}
			}
			if got, err := s.TaskAction("T-1", "merge"); err != nil || got.State != "integrating" {
				t.Fatalf("merge: %v %+v", err, got)
			}
		})
	}
}

func TestSkipCardRollback(t *testing.T) {
	for state, reason := range map[string]string{"paused": "恢复运行", "done": "任务已结束"} {
		t.Run(state, func(t *testing.T) {
			s, id := parkedVerification(t)
			s.testExec(t, "UPDATE tasks SET state=? WHERE id='T-1'", state)
			if _, err := s.Decide(id, "skip"); err == nil || !strings.Contains(err.Error(), reason) {
				t.Fatalf("rejection: %v", err)
			}
			ds, _ := s.Decisions("open")
			task, _ := s.Task("T-1")
			if len(ds) != 1 || len(task.StepSkips) != 0 {
				t.Fatalf("answer not rolled back: %+v %+v", ds, task)
			}
		})
	}
}

func TestSkipParkedDevOnly(t *testing.T) {
	s, sp := schedSetup(t, "medium")
	s.testExec(t, "UPDATE tasks SET state='parked' WHERE id='T-1'")
	s.testExec(t, "UPDATE runs SET state='suspended' WHERE task_id='T-1'")
	got, err := s.TaskAction("T-1", "skip")
	if err != nil || got.State != "verifying" || got.StepSkips[0].Step != "开发" {
		t.Fatalf("task: %v %+v", err, got)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.Kind != "verify" {
		t.Fatalf("next: %v %+v", err, next)
	}
}

func TestUpgradeSkipCards(t *testing.T) {
	s, id := parkedVerification(t)
	opts := json.RawMessage(`[{"id":"retry","label":"重试"},{"id":"cancel","label":"取消任务"}]`)
	s.testExec(t, "UPDATE decisions SET options=?,report_key='' WHERE id=?", string(opts), id)
	s.testExec(t, "UPDATE messages SET body=json_set(body,'$.options',json(?)) WHERE kind='decision'", string(opts))
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err := upgradeSkipCards(tx); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	msgs, _ := s.Messages("pm:demo")
	if !strings.Contains(encodeJSON(msgs), "跳过这一步") {
		t.Fatal("legacy card missing skip")
	}
	if _, err := s.SkipStep("T-1", "小林"); err != nil {
		t.Fatal(err)
	}
	if ds, _ := s.Decisions("open"); len(ds) != 0 {
		t.Fatalf("stale legacy decision: %+v", ds)
	}
}
