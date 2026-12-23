package store

import (
	"strings"
	"testing"
)

// cadora: T-755 C1
// cadora: T-755 C2
// cadora: T-755 C3
// cadora: T-755 C4
// cadora: T-755 C5
// Two projects each get a message, a decision and a debt. Project A's conversation list, its chats' messages
// and its inbox never show project B's records; a message whose owner cannot be found is 「未知」 and shows
// in neither project.
func TestProjectIsolationOfChatsAndInbox(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ conv, text string }{
		{"pm:demo", "A 的 PM 消息"}, {"group:demo", "A 的群聊消息"},
		{"pm:other", "B 的 PM 消息"}, {"group:other", "B 的群聊消息"},
	} {
		if _, err := s.PostMessage(c.conv, "user", "text", map[string]any{"text": c.text}); err != nil {
			t.Fatal(err)
		}
	}
	// A row tagged with B though it sits in A's chat must not show in A's chat (filter is project_id, not the id prefix).
	s.testExec(t, `INSERT INTO messages(id,conversation_id,author,kind,at,body,project_id) VALUES('m-x','pm:demo','user','text',1,'{"text":"B 串进来的"}','other')`)
	// A message whose task is gone: no project can be found.
	if _, err := s.PostMessage("task:T-404", "pm", "text", map[string]any{"text": "没人认领"}); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, `INSERT INTO decisions(id,project_id,question,options,state,created) VALUES('D-a','demo','A 的决策','[]','open',1),('D-b','other','B 的决策','[]','open',1)`)
	s.testExec(t, `INSERT INTO debts(id,project_id,task_id,text,state,created) VALUES('B-a','demo','','A 的欠账','open',1),('B-b','other','','B 的欠账','open',1)`)

	// Every message names its project; the orphan is 「未知」.
	rows, err := s.db.Query("SELECT conversation_id, project_id FROM messages")
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var conv, project string
		rows.Scan(&conv, &project)
		want := map[string]string{"pm:demo": "demo", "group:demo": "demo", "pm:other": "other", "group:other": "other", "task:T-404": UnknownProject}[conv]
		if conv == "pm:demo" && project == "other" {
			continue // the mis-tagged row above
		}
		if project != want {
			t.Errorf("message in %s has project %q, want %q", conv, project, want)
		}
	}
	rows.Close()
	if got := s.ConversationProject("task:T-404"); got != UnknownProject {
		t.Fatalf("ConversationProject(task:T-404) = %q", got)
	}

	// C1: A's conversation list holds only A's chats, and no preview of B's.
	convs, err := s.ProjectConversations("demo", 0)
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, c := range convs {
		ids = append(ids, c.ID)
		if c.ProjectID != "" && c.ProjectID != "demo" || strings.Contains(c.Preview, "B ") {
			t.Fatalf("conversation from another project: %+v", c)
		}
	}
	if strings.Join(ids, ",") != "inbox,pm:demo,group:demo" {
		t.Fatalf("demo conversations = %v", ids)
	}

	// C2 / C5: A's chat pages hold only A's messages; B's hold only B's; the orphan is in neither.
	for project, convs := range map[string][]string{"demo": {"pm:demo", "group:demo"}, "other": {"pm:other", "group:other"}} {
		for _, conv := range convs {
			msgs, _, err := s.MessagesPage(conv, 0, "")
			if err != nil {
				t.Fatal(err)
			}
			if len(msgs) == 0 {
				t.Fatalf("%s: no messages", conv)
			}
			for _, m := range msgs {
				text, _ := m.Body["text"].(string)
				if m.ID == "m-x" || strings.Contains(text, "没人认领") ||
					(project == "demo" && strings.HasPrefix(text, "B ")) || (project == "other" && strings.HasPrefix(text, "A ")) {
					t.Fatalf("%s shows another project's message %s %q", conv, m.ID, text)
				}
			}
		}
	}
	if _, _, err := s.MessagesPage("pm:demo", 0, "m-x"); err == nil {
		t.Fatal("paging pm:demo before another project's message should fail")
	}
	if all, err := s.Messages("pm:demo"); err != nil || len(all) != 1 {
		t.Fatalf("Messages(pm:demo) = %+v %v", all, err)
	}

	// C3: A's inbox holds A's decision and debt, never B's.
	items, err := s.InboxFor("demo")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, it := range items {
		seen[it.ID] = true
		if it.ProjectID != "" && it.ProjectID != "demo" {
			t.Fatalf("inbox item from another project: %+v", it)
		}
	}
	if !seen["decision:D-a"] || !seen["debt:demo"] || seen["decision:D-b"] || seen["debt:other"] {
		t.Fatalf("demo inbox = %v", seen)
	}
	// C4: 「未知」 is not a project to list.
	if _, err := s.InboxFor(UnknownProject); err == nil {
		t.Fatal("InboxFor(未知) should be refused")
	}
	if _, err := s.ProjectConversations(UnknownProject, 0); err == nil {
		t.Fatal("ProjectConversations(未知) should be refused")
	}
	// Without a project the global inbox still lists both.
	all, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	both := 0
	for _, it := range all {
		if it.ID == "decision:D-a" || it.ID == "decision:D-b" {
			both++
		}
	}
	if both != 2 {
		t.Fatalf("global inbox = %+v", all)
	}
}

// The v77 backfill gives old rows (project_id NULL) their project by conversation, then task, else 「未知」,
// and running it twice changes nothing.
func TestMessageProjectBackfillIdempotent(t *testing.T) {
	s, _ := schedSetup(t)
	task, err := s.CreateTask("demo", NewTask{Title: "t", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	for _, conv := range []string{"pm:demo", "task:" + task.ID, "pm:gone", "inbox"} {
		if _, err := s.PostMessage(conv, "user", "text", map[string]any{"text": "x"}); err != nil {
			t.Fatal(err)
		}
	}
	// A message in an unknown conversation that names its task in the body.
	s.testExec(t, `INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES('m-body','misc','pm','result',1,?)`, `{"taskId":"`+task.ID+`"}`)
	s.testExec(t, "UPDATE messages SET project_id=NULL")
	read := func() map[string]string {
		got := map[string]string{}
		rows, err := s.db.Query("SELECT id, conversation_id, project_id FROM messages")
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var id, conv string
			var project *string
			rows.Scan(&id, &conv, &project)
			if project == nil {
				got[conv] = "NULL"
			} else {
				got[conv] = *project
			}
		}
		return got
	}
	var first map[string]string
	for i := range 2 {
		tx, err := s.db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		m, err := withoutExistingColumns(tx, schemaV77)
		if err == nil {
			_, err = tx.Exec(m)
		}
		if err != nil {
			tx.Rollback()
			t.Fatalf("run %d: %v", i+1, err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		got := read()
		want := map[string]string{"pm:demo": "demo", "task:" + task.ID: "demo", "pm:gone": UnknownProject, "inbox": "", "misc": "demo"}
		for k, v := range want {
			if got[k] != v {
				t.Fatalf("run %d: %s → %q, want %q (%v)", i+1, k, got[k], v, got)
			}
		}
		if first == nil {
			first = got
		}
	}
}

// cadora: T-755 C3
// cadora: T-755 C4
// A space shared by two projects, or assigned to none, cannot be told to belong to either: its offline and
// quota alerts are 「未知」 and show in neither project's inbox. A space only one project uses shows there.
func TestSharedSpaceAlertsStayOutOfProjectInboxes(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, `INSERT INTO spaces(id,name,state) VALUES('sp-shared','共享机','offline'),('sp-demo','A 独占机','offline'),('sp-none','闲置机','offline')`)
	s.testExec(t, `INSERT INTO space_assignments(project_id,space_id) VALUES('demo','sp-shared'),('other','sp-shared'),('demo','sp-demo')`)
	s.testExec(t, `INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES('sp-shared','codex','limited',?),('sp-demo','codex','limited',?)`,
		s.now()+3600_000, s.now()+3600_000)
	ids := func(project string) map[string]string {
		items, err := s.InboxFor(project)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]string{}
		for _, it := range items {
			if it.Kind == "space" || it.Kind == "quota" {
				got[it.ID] = it.ProjectID
			}
		}
		return got
	}
	demo, other := ids("demo"), ids("other")
	for _, shared := range []string{"space:sp-shared", "quota:sp-shared:codex", "space:sp-none"} {
		if _, ok := demo[shared]; ok {
			t.Fatalf("demo inbox shows %s: %v", shared, demo)
		}
		if _, ok := other[shared]; ok {
			t.Fatalf("other inbox shows %s: %v", shared, other)
		}
	}
	if demo["space:sp-demo"] != "demo" || demo["quota:sp-demo:codex"] != "demo" {
		t.Fatalf("demo inbox misses its own space alerts: %v", demo)
	}
	if len(other) != 0 {
		t.Fatalf("other inbox = %v", other)
	}
	all, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, it := range all {
		if it.ID == "space:sp-shared" || it.ID == "quota:sp-shared:codex" {
			n++
		}
	}
	if n != 2 {
		t.Fatalf("all-projects inbox should still list the shared space alerts: %+v", all)
	}
}
