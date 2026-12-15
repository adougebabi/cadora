package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// T-444: a reply stores the id of the message it quotes and reads it back as replyToMessageId.
func TestQuotedReplyStoredAndReturned(t *testing.T) {
	PasswordRounds = 1000
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	src, err := s.PostMessage("group:demo", "pm", "text", map[string]any{"text": "T-1 已派给 Codex"})
	if err != nil {
		t.Fatal(err)
	}
	other, _ := s.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "私聊里的一句"})

	reply, err := s.PostUserReply("group:demo", "收到", "", nil, src.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reply.Body["replyToMessageId"] != src.ID {
		t.Fatalf("returned reply body = %v", reply.Body)
	}
	plain, err := s.PostUserReply("group:demo", "不带引用", "", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	msgs, _, err := s.MessagesPage("group:demo", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]any{}
	for _, m := range msgs {
		got[m.ID] = m.Body["replyToMessageId"]
	}
	if got[reply.ID] != src.ID || got[plain.ID] != nil || got[src.ID] != nil {
		t.Fatalf("replyToMessageId per message = %v", got)
	}

	// Quoting a message of another conversation, or one that does not exist, is refused and stores nothing.
	for _, bad := range []string{other.ID, "m-missing"} {
		if _, err := s.PostUserReply("group:demo", "跨会话", "", nil, bad); err == nil {
			t.Fatalf("reply to %s accepted", bad)
		}
	}
	if all, _ := s.Messages("group:demo"); len(all) != 3 {
		t.Fatalf("messages after refused replies = %d, want 3", len(all))
	}

	// The quoted message going away later does not break reading; the reply keeps its link.
	if _, err := s.db.Exec("DELETE FROM messages WHERE id=?", src.ID); err != nil {
		t.Fatal(err)
	}
	all, err := s.Messages("group:demo")
	if err != nil || len(all) != 2 || all[0].Body["replyToMessageId"] != src.ID {
		t.Fatalf("after delete: %+v err=%v", all, err)
	}
}

// T-444: the reply_to migration runs on an older database, and replays safely when the column is already there.
func TestReplyToMigration(t *testing.T) {
	v := len(migrations) - 1 // the version just before reply_to
	for _, name := range []string{"before", "replay"} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "old.db")
			db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
			if err != nil {
				t.Fatal(err)
			}
			for i := 0; i < v; i++ {
				if _, err := db.Exec(migrations[i]); err != nil {
					db.Close()
					t.Fatalf("apply schema v%d: %v", i+1, err)
				}
			}
			stmts := []string{
				`INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES('m-old','pm:demo','user','text',1,'{"text":"旧消息"}')`,
			}
			if name == "replay" { // a database that already got the column but still records the older version
				stmts = append(stmts, migrations[v])
			}
			stmts = append(stmts, "PRAGMA user_version = "+itoa(v))
			for _, q := range stmts {
				if _, err := db.Exec(q); err != nil {
					db.Close()
					t.Fatal(err)
				}
			}
			db.Close()

			s, err := Open(path)
			if err != nil {
				t.Fatalf("Open: %v", err)
			}
			defer s.Close()
			msgs, err := s.Messages("pm:demo")
			if err != nil || len(msgs) != 1 || msgs[0].Body["replyToMessageId"] != nil {
				t.Fatalf("old message = %+v err=%v", msgs, err)
			}
			if _, err := s.PostUserReply("pm:demo", "回复", "", nil, "m-old"); err != nil {
				t.Fatal(err)
			}
		})
	}
}
