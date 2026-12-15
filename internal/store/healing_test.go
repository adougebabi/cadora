package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestHealingQueuedAssignmentWithOverlap(t *testing.T) {
	for _, tc := range []struct {
		name     string
		takeover bool
	}{
		{name: "keep current bot on fallback"},
		{name: "take over when fallback is on a disallowed space", takeover: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, space := schedSetup(t)
			const claude = "demo-dev-1"
			codex, err := s.AddBot("demo", "dev", "Codex", "codex")
			if err != nil {
				t.Fatal(err)
			}
			blocker, err := s.CreateTask("demo", NewTask{
				Title: "Overlapping edit", Bot: claude, Areas: []string{"web/src/components/chat/mobile-chat-bar.tsx"},
			})
			if err != nil {
				t.Fatal(err)
			}
			s.testExec(t, "UPDATE spaces SET slots=2 WHERE id=?", space)
			active, err := s.NextRun(space)
			if err != nil || active == nil || active.TaskID != blocker.ID {
				t.Fatalf("start overlapping edit: %v %v", active, err)
			}
			task, err := s.CreateTask("demo", NewTask{
				Title: "Queued rework", Bot: codex.ID, Pool: true, Areas: []string{"web/src/components/chat"},
			})
			if err != nil {
				t.Fatal(err)
			}
			runs, err := s.Runs(task.ID)
			if err != nil || len(runs) != 1 {
				t.Fatalf("read queue: %v %v", runs, err)
			}
			queued := runs[0].ID
			// Recreate the investigation's started task and isolate the WIP count from the blocker.
			s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,result)
				VALUES('R-90001',?,'dev',?,?,'Codex','succeeded',1,2,'{}')`, task.ID, codex.ID, space)
			s.testExec(t, "UPDATE tasks SET bot_id='' WHERE id=?", blocker.ID)
			settings, err := json.Marshal(map[string]any{"botWipCap": 1, "devSpaces": []string{space}})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.SaveSettings("demo", settings); err != nil {
				t.Fatal(err)
			}
			s.testExec(t, "UPDATE bots SET fallback_engine='script' WHERE id IN (?,?)", claude, codex.ID)
			if _, err := s.Hello(space, "v", Detected{Engines: []string{"script"}}, nil); err != nil {
				t.Fatal(err)
			}
			wantBot, wantMessages := codex.ID, 0
			if tc.takeover {
				wantBot, wantMessages = claude, 1
				s.testExec(t, "UPDATE bots SET fallback_engine='gemini' WHERE id=?", codex.ID)
				code, err := s.CreateInvite()
				if err != nil {
					t.Fatal(err)
				}
				other, _, err := s.JoinSpace(code, "Outside dev spaces", 1, nil, Detected{Engines: []string{"codex", "gemini"}})
				if err != nil {
					t.Fatal(err)
				}
				if err := s.AssignSpace("demo", other); err != nil {
					t.Fatal(err)
				}
			}

			before, err := s.Task(task.ID)
			if err != nil || before.QueueRank == 0 || !strings.Contains(before.Waiting, "改动范围重叠") {
				t.Fatalf("expected overlap in queue: %+v %v", before, err)
			}
			if got, err := s.NextRun(space); err != nil || got != nil {
				t.Fatalf("claimed overlapping work: %+v %v", got, err)
			}
			for i := range 4 {
				if err := s.Sweep(); err != nil {
					t.Fatal(err)
				}
				got, err := s.Task(task.ID)
				if err != nil {
					t.Fatal(err)
				}
				if got.BotID != wantBot || got.QueuePos != before.QueuePos || got.QueueRank != before.QueueRank || got.Waiting != before.Waiting {
					t.Fatalf("sweep %d: bot=%s position=%d rank=%d waiting=%q, want bot=%s position=%d rank=%d waiting=%q",
						i+1, got.BotID, got.QueuePos, got.QueueRank, got.Waiting, wantBot, before.QueuePos, before.QueueRank, before.Waiting)
				}
				var bot, state string
				var started int64
				if err := s.db.QueryRow("SELECT bot_id,state,started FROM runs WHERE id=?", queued).Scan(&bot, &state, &started); err != nil || bot != wantBot || state != "queued" || started != 0 {
					t.Fatalf("sweep %d: run=%s bot=%s state=%s started=%d err=%v", i+1, queued, bot, state, started, err)
				}
			}
			var messages int
			if err := s.db.QueryRow(`SELECT count(*) FROM messages
				WHERE json_extract(body,'$.taskId')=? AND json_extract(body,'$.text') LIKE '%改派给%'`, task.ID).Scan(&messages); err != nil || messages != wantMessages {
				t.Fatalf("reassignment messages=%d, want %d: %v", messages, wantMessages, err)
			}

			if _, err := s.TaskAction(blocker.ID, "cancel"); err != nil {
				t.Fatal(err)
			}
			got, err := s.NextRun(space)
			if err != nil || got == nil || got.RunID != queued || got.Engine.Key != "script" {
				t.Fatalf("claim original run after overlap clears: %+v %v", got, err)
			}
			runs, err = s.Runs(task.ID)
			if err != nil || len(runs) != 2 || runs[0].ID != queued || runs[0].BotID != wantBot || runs[0].State != "running" {
				t.Fatalf("expected one claimed run and its predecessor: %v %v", runs, err)
			}
		})
	}
}

func TestHealingReconcilesOnlyMissingClaims(t *testing.T) {
	s, sp := schedSetup(t, "medium")
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(err, run)
	}
	if _, err = s.RunEvents(sp, run.RunID, []RunEvent{{Kind: "log", Text: "worker tail"}}); err != nil {
		t.Fatal(err)
	}
	waiting, err := s.CreateTask("demo", NewTask{Title: "priority", Bot: "demo-dev-1", Priority: "high"})
	if err != nil {
		t.Fatal(err)
	}
	hello := func(ids ...string) {
		t.Helper()
		if _, err := s.Hello(sp, "v", Detected{Engines: []string{"claude"}}, append([]string{}, ids...)); err != nil {
			t.Fatal(err)
		}
	}
	now := s.Now()
	s.Now = func() time.Time { return now }
	hello()
	now = now.Add(70 * time.Second)
	hello(run.RunID)
	hello()
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatal("released a live claim", r, err)
	}
	now = now.Add(70 * time.Second)
	hello()
	hello()
	lines, err := s.RunLog(run.RunID, 20)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"运行清单没有 " + run.RunID, "日志末尾：worker tail", "上游：无", "demo-dev-1=working", "Claude Code=ok"} {
		if !strings.Contains(strings.Join(lines, "\n"), want) {
			t.Fatal(want, lines)
		}
	}
	if r, err := s.NextRun(sp); err != nil || r == nil || r.TaskID != waiting.ID {
		t.Fatal("queue did not continue", r, err)
	}
	messages, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, m := range messages {
		text, _ := m.Body["text"].(string)
		if !strings.Contains(text, "我释放了") {
			continue
		}
		count++
		if m.Author != "pm" || !strings.Contains(text, run.TaskID) || !strings.Contains(text, "@") || strings.Contains(text, "worker tail") || m.Body["detail"] == nil || m.Body["speaker"] == nil || m.Body["refs"] == nil || m.Body["mentions"] == nil {
			t.Fatal(m)
		}
	}
	if count != 1 {
		t.Fatal(count)
	}
}

func TestHealingReassignsWithFullSlots(t *testing.T) {
	s, sp := schedSetup(t, "small")
	if _, err := s.NextRun(sp); err != nil {
		t.Fatal(err)
	}
	bot, err := s.AddBot("demo", "dev", "Codex", "codex")
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", NewTask{Title: "needs bot", Bot: "demo-dev-1", Pool: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Hello(sp, "v", Detected{Engines: []string{"codex"}}, nil); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	runs, err := s.Runs(task.ID)
	if err != nil || len(runs) != 1 || runs[0].BotID != bot.ID || runs[0].State != "queued" {
		t.Fatal(err, runs)
	}
	lines, err := s.RunLog(runs[0].ID, 30)
	if err != nil || strings.Count(strings.Join(lines, "\n"), "改派给 @Codex") != 1 {
		t.Fatal(err, lines)
	}
}

func TestHealingEscalatesOnceOnWriteFailure(t *testing.T) {
	s, _ := schedSetup(t, "small")
	s.testExec(t, "DELETE FROM runs")
	s.testExec(t, "CREATE TRIGGER fail_repair BEFORE INSERT ON runs BEGIN SELECT RAISE(ABORT,'cannot queue'); END")
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "DROP TRIGGER fail_repair")
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	task, err := s.Task("T-1")
	if err != nil || task.State != "parked" {
		t.Fatal(task, err)
	}
	var n int
	if err := s.db.QueryRow("SELECT count(*) FROM decisions WHERE kind='pm_healing' AND state='open'").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if runs, err := s.Runs(task.ID); err != nil || len(runs) != 0 {
		t.Fatal(err, runs)
	}
}

func TestHealingDispatchAlert(t *testing.T) {
	s, _ := schedSetup(t, "medium", "small")
	select {
	case <-s.QueueChanged():
	default:
		t.Fatal("dispatch did not wake patrol")
	}
	s.testExec(t, "UPDATE spaces SET state='offline'")
	for range 2 {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, m := range msgs {
		text, _ := m.Body["text"].(string)
		if strings.Contains(text, "派工停了") {
			n++
			if !strings.Contains(text, "没有在线空间") || !strings.Contains(text, "需要你运行 `cadora space run`") || m.Author != "pm" || m.Body["detail"] == nil {
				t.Fatal(m)
			}
		}
	}
	if n != 1 {
		t.Fatal(n, msgs)
	}
}

func TestHealingPicksUpSuspensionWhenCodexArrives(t *testing.T) {
	s, sp := schedSetup(t)
	task, err := s.CreateTask("demo", NewTask{Title: "pool", Bot: "demo-dev-1", Pool: true})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(run, err)
	}
	if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "quota", Summary: "account quota"}); err != nil {
		t.Fatal(err)
	}
	bot, err := s.AddBot("demo", "dev", "Codex", "codex")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Hello(sp, "v", Detected{Engines: []string{"claude", "codex"}}, nil); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.Task(task.ID)
	if err != nil || got.BotID != bot.ID || got.State != "ready" {
		t.Fatal(got, err)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.Engine.Key != "codex" {
		t.Fatal(next, err)
	}
	if err := s.ResetQuota(sp, "Claude Code", "operator", 0); err != nil {
		t.Fatal(err)
	}
	runs, err := s.Runs(task.ID)
	if err != nil || len(runs) != 2 {
		t.Fatal(runs, err)
	}
}

func TestHealingInspectsUpstreamChain(t *testing.T) {
	s, sp := schedSetup(t, "medium", "medium", "medium")
	s.testExec(t, `UPDATE tasks SET state='paused' WHERE id='T-1'`)
	s.testExec(t, `UPDATE tasks SET deps='["T-1"]' WHERE id='T-2'`)
	s.testExec(t, `UPDATE tasks SET deps='["T-2"]' WHERE id='T-3'`)
	s.testExec(t, `DELETE FROM runs WHERE task_id='T-3'`)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	runs, err := s.Runs("T-3")
	if err != nil || len(runs) != 1 {
		t.Fatal(err, runs)
	}
	lines, err := s.RunLog(runs[0].ID, 30)
	log := strings.Join(lines, "\n")
	if err != nil || !strings.Contains(log, "T-1=paused") || !strings.Contains(log, "T-2=ready") {
		t.Fatal(err, log)
	}
	if r, err := s.NextRun(sp); err != nil || r != nil {
		t.Fatal(err, r)
	}
}

func TestHealingLastRunQuotaAlert(t *testing.T) {
	s, sp := schedSetup(t, "small")
	run, err := s.NextRun(sp)
	if err != nil || run == nil {
		t.Fatal(err, run)
	}
	if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "quota", Summary: "exhausted"}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, m := range msgs {
		text, _ := m.Body["text"].(string)
		if strings.Contains(text, "额度用尽") {
			n++
			if !strings.Contains(text, "派工停了") || !strings.Contains(text, "cadora project status demo") || m.Author != "bot:demo-dev-1" {
				t.Fatal(m)
			}
		}
	}
	if n != 1 {
		t.Fatal(n)
	}
}
