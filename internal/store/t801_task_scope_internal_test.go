package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// scopedMessages is everything the project's chats hold, as stored.
func scopedMessages(t *testing.T, s *Store, project string) string {
	t.Helper()
	var all strings.Builder
	for _, conv := range []string{"group:" + project, "pm:" + project} {
		msgs, err := s.Messages(conv)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(msgs)
		all.Write(raw)
	}
	return all.String()
}

// cadora: T-801 C4
// demo's slot is held by a run of other that its space no longer runs. Diagnosis, healing and patrol
// records seen from demo do not name other's task; the slot is still released, and other is told.
func TestSharedSlotNoticesNameOnlyOwnTasks(t *testing.T) {
	s, now, sp, ids := patrolSetup(t, true, 1)
	mine := ids[0]
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	spec, _ := s.NextRun(sp)
	if spec == nil {
		t.Fatal("no run")
	}
	// The running task is other's; demo gets a task of its own.
	theirs := spec.TaskID
	s.testExec(t, "UPDATE tasks SET project_id='other' WHERE id=?", theirs)
	s.testExec(t, "DELETE FROM messages")
	if mine == theirs {
		task, err := s.CreateTask("demo", NewTask{Title: "本项目的任务", Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		mine = task.ID
	}
	*now = now.Add(time.Minute)
	s.RunEvents(sp, spec.RunID, nil)
	if _, err := s.Hello(sp, "test", Detected{OS: "linux", Engines: []string{"claude"}}, []string{}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Patrol("test"); err != nil {
		t.Fatal(err)
	}
	named := func(what string, v any) {
		t.Helper()
		if raw := encodeJSON(v); strings.Contains(raw, theirs+`"`) || strings.Contains(raw, theirs+"（") || strings.Contains(raw, theirs+"）") || strings.Contains(raw, theirs+" ") {
			t.Errorf("%s names %s: %s", what, theirs, raw)
		}
	}
	list, err := s.Anomalies("demo", true)
	if err != nil || len(list) == 0 {
		t.Fatalf("demo's patrol records = %+v %v", list, err)
	}
	named("patrol records", list)
	d, err := s.DiagnoseDispatch("demo")
	if err != nil || len(d.Ghosts) != 1 {
		t.Fatalf("diagnosis = %+v %v", d, err)
	}
	named("diagnosis", d)
	h, err := s.HealDispatch("demo")
	if err != nil || h.Text == "" {
		t.Fatalf("heal = %+v %v", h, err)
	}
	named("heal", h)
	if n := countRows(t, s, "SELECT COUNT(*) FROM runs WHERE space_id=? AND state='running'", sp); n != 0 {
		t.Fatalf("slot still held: %d", n)
	}
	named("demo's chats", scopedMessages(t, s, "demo"))
	if got := scopedMessages(t, s, "other"); !strings.Contains(got, theirs) {
		t.Errorf("other was not told about %s: %s", theirs, got)
	}
}

// cadora: T-801 C4
// Whatever writes a message or card into a project's chat, another project's task number does not show;
// what the person typed, the inbox chat and data fields stay as they are.
func TestMessagesNameOnlyOwnTasks(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	bots, _ := s.Bots("other")
	bot := ""
	for _, b := range bots {
		if b.Role == "dev" {
			bot = b.ID
		}
	}
	o, err := s.CreateTask("other", NewTask{Title: "o", Bot: bot})
	if err != nil {
		t.Fatal(err)
	}
	d, err := s.CreateTask("demo", NewTask{Title: "d", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	body := func() map[string]any {
		return map[string]any{"text": o.ID + " 在跑，" + d.ID + " 在等", "taskId": o.ID, "raw": o.ID,
			"steps": []map[string]string{{"label": "看看 " + o.ID, "state": "done"}}}
	}
	check := func(what string, id string) {
		t.Helper()
		var raw string
		if err := s.db.QueryRow("SELECT body FROM messages WHERE id=?", id).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		decodeJSON(raw, &got)
		step := got["steps"].([]any)[0].(map[string]any)["label"]
		if got["text"] != "其他项目的任务 在跑，"+d.ID+" 在等" || got["taskId"] != nil || step != "看看 其他项目的任务" || got["raw"] != o.ID {
			t.Errorf("%s = %s", what, raw)
		}
		if refs, _ := got["refs"].([]any); strings.Contains(encodeJSON(refs), o.ID) {
			t.Errorf("%s still links to %s: %s", what, o.ID, raw)
		}
	}
	m, err := s.PostMessage("group:demo", "pm", "progress", body())
	if err != nil {
		t.Fatal(err)
	}
	check("posted", m.ID)
	if err := s.UpdateMessage(m.ID, body()); err != nil {
		t.Fatal(err)
	}
	check("updated", m.ID)
	for conv, author := range map[string]string{"pm:demo": "user", "inbox": "inbox", "group:other": "pm"} {
		m, err := s.PostMessage(conv, author, "text", map[string]any{"text": "说说 " + o.ID})
		if err != nil {
			t.Fatal(err)
		}
		if text, _ := m.Body["text"].(string); !strings.Contains(text, o.ID) {
			t.Errorf("%s by %s = %q", conv, author, text)
		}
	}
}
